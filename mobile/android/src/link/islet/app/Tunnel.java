package link.islet.app;

import android.app.*;
import android.content.*;
import android.net.*;
import android.os.Build;
import android.system.OsConstants;
import java.io.IOException;
import java.net.InetAddress;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;
import libtailscale.IPNService;
import libtailscale.VPNServiceBuilder;
import libtailscale.Libtailscale;

public final class Tunnel extends android.net.VpnService implements IPNService {
    static final String STOP="link.islet.app.STOP";
    static final ScheduledExecutorService worker=Executors.newSingleThreadScheduledExecutor();
    static volatile Tunnel active;
    static volatile String status="未连接",match="",browser="",error="";
    static volatile JSONObject state=new JSONObject();
    static volatile boolean foreground;
    static volatile Join pending;
    static void abandon(Context context){
        Context app=context.getApplicationContext();
        prefs(app).edit().putBoolean("recover",false).apply();
        worker.execute(()->{
            try{
                Engine e=Engine.existing();
                if(e==null){
                    app.getSharedPreferences("engine",0).edit().remove("pending-pair").commit();
                    return;
                }
                String saved=e.decryptFromPref("pending-pair");
                e.encryptToPref("pending-pair","");
                if(!saved.isEmpty())Join.restore(e,new JSONObject(saved)).release();
            }catch(Exception ignored){/* Any outstanding ticket expires server-side. */}
        });
    }
    static SharedPreferences prefs(Context c){return c.getSharedPreferences("islet",0);}
    static String host(Context c){return prefs(c).getString("host","");}
    final String uid=UUID.randomUUID().toString();
    volatile boolean ending,tun;
    boolean attached,approved,opened,restoring;
    volatile boolean resumable;
    int pollFailures;
    long deadline,started;
    String lastText="",authId;
    Join join;
    Engine engine;
    ScheduledFuture<?> tick;

    public String id(){return uid;}
    public VPNServiceBuilder newBuilder(){
        final Builder b=new Builder().setSession("IsletLink · 屿连").setConfigureIntent(open())
            .allowFamily(OsConstants.AF_INET).allowFamily(OsConstants.AF_INET6);
        if(Build.VERSION.SDK_INT>=29)b.setMetered(false);
        try{b.addDisallowedApplication(getPackageName());}
        catch(Exception e){throw new IllegalStateException(e);}
        return new VPNServiceBuilder(){
            public void setMTU(int mtu){b.setMtu(mtu);}
            public void addAddress(String a,int n){b.addAddress(a,n);}
            public void addDNSServer(String a){b.addDnsServer(a);}
            public void addRoute(String a,int n){b.addRoute(a,n);}
            public void addSearchDomain(String a){b.addSearchDomain(a);}
            public void excludeRoute(String a,int n)throws Exception{
                if(Build.VERSION.SDK_INT>=33)b.excludeRoute(new IpPrefix(InetAddress.getByName(a),n));
            }
            public libtailscale.ParcelFileDescriptor establish()throws Exception{
                if(ending)throw new IOException("stopped");
                android.os.ParcelFileDescriptor p=b.establish();
                if(p==null)throw new IOException("permission");
                return p::detachFd;
            }
        };
    }
    public void updateVpnStatus(boolean value){tun=value;}
    public void close(){disconnectVPN();}
    public void disconnectVPN(){finish("隧道建立失败，请检查系统 VPN 授权。");}
    private PendingIntent open(){
        return PendingIntent.getActivity(this,1,new Intent(this,Main.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE);
    }
    private void show(String text){
        if(ending||text.equals(lastText))return;
        status=lastText=text;
        NotificationManager nm=getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("network","网络连接",NotificationManager.IMPORTANCE_LOW));
        PendingIntent stop=PendingIntent.getService(this,2,new Intent(this,Tunnel.class).setAction(STOP),PendingIntent.FLAG_IMMUTABLE);
        Notification n=new Notification.Builder(this,"network").setSmallIcon(R.drawable.notification)
            .setContentTitle("IsletLink · 屿连").setContentText(text).setContentIntent(open()).setOngoing(true)
            .setOnlyAlertOnce(true).addAction(new Notification.Action.Builder(null,"断开",stop).build()).build();
        startForeground(8,n);
    }
    public int onStartCommand(Intent intent,int flags,int startId){
        if(intent!=null&&STOP.equals(intent.getAction())){finish("");return START_NOT_STICKY;}
        if(active==this)return START_STICKY;
        join=pending;pending=null;
        if(join==null&&!prefs(this).getBoolean("wanted",false)&&!prefs(this).getBoolean("recover",false)){stopSelf();return START_NOT_STICKY;}
        error=browser=match="";state=new JSONObject();
        active=this;started=System.currentTimeMillis();
        show("正在连接");
        worker.execute(()->{
            try{
                go.Seq.setContext(getApplicationContext());
                String saved=host(this);
                boolean enrollment=join!=null;
                if(enrollment){
                    if(!saved.isEmpty()&&!saved.equals(join.host))throw new IOException("site");
                    show("正在验证服务器");
                    join.discover(prefs(this).getString("pin",""));
                    if(ending)return;
                    if(!prefs(this).edit().putString("host",join.host).putString("pin",join.pin).commit())throw new IOException("disk");
                    saved=join.host;
                }
                if(saved.isEmpty())throw new IOException("site");
                if(ending)return;
                show("正在启动网络");
                engine=Engine.get(this,saved);
                JSONObject initial=engine.status();
                restoring=!enrollment&&prefs(this).getBoolean("recover",false);
                if(restoring){
                    String savedClaim=engine.decryptFromPref("pending-pair");
                    if(!savedClaim.isEmpty()&&!"Running".equals(initial.optString("BackendState"))){
                        JSONObject v=new JSONObject(savedClaim);
                        join=Join.restore(engine,v);
                        authId=v.optString("auth","");
                        if(authId.isEmpty())authId=null;
                        deadline=join.expires+300000;
                    }
                }
                if(ending)return;
                if(enrollment){
                    engine.encryptToPref("pending-pair","");
                    if(join.pairing()){
                        show("正在验证配对码");
                        join.send("reserve","","");
                        join.checkpoint(engine,null);
                    }
                    deadline=join.pairing()?join.expires:System.currentTimeMillis()+300000;
                    if(!ending){
                        if(!prefs(this).edit().putBoolean("recover",true).commit())throw new IOException("disk");
                        engine.login();
                    }
                }else engine.running(true);
                if(ending)return;
                Libtailscale.requestVPN(this);
                attached=true;
                schedule(0);
            }catch(Exception e){fail(e);}
        });
        return START_STICKY;
    }
    void schedule(int seconds){if(!ending)tick=worker.schedule(this::poll,seconds,TimeUnit.SECONDS);}
    void poll(){
        if(ending)return;
        try{
            JSONObject s=engine.status();
            if(ending)return;
            String phase=s.optString("BackendState");
            long now=System.currentTimeMillis();
            if(deadline!=0&&now>deadline&&!("Running".equals(phase)&&tun))
                throw new IOException(approved?"waiting":authId!=null?"uncertain":"expired");
            if((restoring||(deadline!=0&&now>deadline))&&"Running".equals(phase)&&tun&&s.optJSONObject("Self")!=null){
                approved=true;
                if(join!=null)join.ticket=null;
            }
            if(join!=null&&join.pairing()&&!approved){
                String url=s.optString("AuthURL");
                if(authId==null&&valid(url)){
                    authId=url.substring(url.lastIndexOf('/')+1);
                    show("正在请求主设备批准");
                    join.checkpoint(engine,authId);
                    JSONObject result;
                    try{result=join.send("attach",authId,engine.getDeviceName());}
                    catch(java.net.SocketException | java.net.SocketTimeoutException | java.net.UnknownHostException ex){
                        show("正在核对配对请求");schedule(2);return;
                    }
                    if(ending)return;
                    match=result.getString("match");
                    if(!match.matches("[0-9]{6}"))throw new IOException("service");
                    show("请在主设备核对数字");
                }else if(authId!=null){
                    JSONObject r;
                    try{
                        r=join.send("poll","","");
                        pollFailures=0;
                    }catch(java.net.SocketException | java.net.SocketTimeoutException | java.net.UnknownHostException transientFailure){
                        pollFailures++;
                        show("网络中断，正在重试配对");
                        schedule(Math.min(10,2*pollFailures));
                        return;
                    }
                    if(ending)return;
                    String result=r.optString("state");
                    if("uncertain".equals(result))throw new IOException("uncertain");
                    if("pending".equals(result)){
                        if(!r.has("match")){
                            if(join.protocol<2||!valid(url)||!url.endsWith("/"+authId))throw new IOException("ended");
                            authId=null;schedule(1);return;
                        }
                        match=r.getString("match");
                        if(!match.matches("[0-9]{6}"))throw new IOException("service");
                        show("请在主设备核对数字");
                    }
                    if("rejected".equals(result))throw new IOException("rejected");
                    if("failed".equals(result))throw new IOException("failed");
                    if("approved".equals(result)){
                        approved=true;match="";join.ticket=null;engine.encryptToPref("pending-pair","");deadline=now+60000;show("已批准，正在入网");
                    }
                }else show("正在申请设备注册");
            }else if(join!=null&&!join.pairing()&&valid(s.optString("AuthURL"))&&!"Running".equals(phase)){
                browser=s.getString("AuthURL");
                show("请在浏览器完成登录");
            }else if(join==null&&("NeedsLogin".equals(phase)||"NeedsMachineAuth".equals(phase))&&now-started>12000&&engine.physical!=null){
                if(restoring&&now-started<45000){show("正在核对已有网络身份");schedule(3);return;}
                prefs(this).edit().putBoolean("recover",false).apply();
                prefs(this).edit().putBoolean("registered",false).apply();
                throw new IOException("login");
            }
            if("Running".equals(phase)&&tun&&(join==null||!join.pairing()||approved)){
                if(join!=null){join.ticket=null;join.release();join=null;}
                if(prefs(this).getBoolean("recover",false)){
                    engine.encryptToPref("pending-pair","");
                    prefs(this).edit().putBoolean("recover",false).apply();
                }
                restoring=false;approved=false;
                if(ending)return;
                match=browser="";deadline=0;
                if(!prefs(this).getBoolean("registered",false)||!prefs(this).getBoolean("wanted",false))
                    prefs(this).edit().putBoolean("registered",true).putBoolean("wanted",true).apply();
                state=s;
                JSONObject self=s.optJSONObject("Self");
                if(self!=null&&self.optBoolean("Online")){
                    String expiry=self.optString("KeyExpiry","");
                    if(!expiry.equals(prefs(this).getString("expiry","")))prefs(this).edit().putString("expiry",expiry).apply();
                }
                show(engine.physical!=null&&self!=null&&self.optBoolean("Online")?"已连接":"正在恢复网络");
            }else if(join==null){
                state=new JSONObject();
                show(engine.physical==null?"等待网络恢复":now-started>45000?"正在恢复私网，请检查服务器或断开后重试":"正在连接");
            }
            else if(!approved&&authId==null&&browser.isEmpty()&&now-started>45000)throw new IOException("login");
            schedule(join!=null?2:foreground?4:20);
        }catch(Exception e){fail(e);}
    }
    boolean valid(String url){
        String prefix=engine.origin+"/register/";
        return url.startsWith(prefix)&&url.substring(prefix.length()).matches("hskey-authreq-[A-Za-z0-9_-]{24}");
    }
    void fail(Exception e){
        String msg;
        switch(String.valueOf(e.getMessage())){
            case "trust":case "site":msg="站点签名、地址或指纹不匹配，请核对服务器。";break;
            case "first":msg="请先在桌面端使用域名和公钥指纹初始化服务器。";break;
            case "denied":case "code":msg="配对码不正确、已使用或失效，请在主设备重新生成。";break;
            case "proof":msg="签名校验失败，请开启手机自动校时后重试。";break;
            case "limit":msg="请求过于频繁，请稍后再试。";break;
            case "ended":msg="配对已取消或过期，请在主设备重新生成。";break;
            case "expired":msg="接入已超时，请确认主设备上的结果后重试。";break;
            case "waiting":case "uncertain":msg="注册结果需核对，请先恢复连接并查看主设备列表。";break;
            case "forbidden":msg="服务器不支持手机配对，请升级设备服务或选择账号登录。";break;
            case "rejected":msg="主设备拒绝了本次加入。";break;
            case "login":msg="设备授权失效或需要重新确认，请使用原账号登录。";break;
            case "service":msg="设备服务不可用，请检查域名和服务器版本。";break;
            default:msg="连接未完成，请检查网络、服务器和 VPN 权限后重试。";
        }
        if(e instanceof java.net.UnknownHostException)msg="域名解析失败，请检查网络与服务器地址。";
        else if(e instanceof java.net.SocketTimeoutException)msg="服务器响应超时，请检查网络并重试。";
        resumable=e instanceof java.net.SocketException||e instanceof java.net.UnknownHostException||
            e instanceof java.net.SocketTimeoutException;
        if("uncertain".equals(e.getMessage())||("ended".equals(e.getMessage())&&authId!=null))approved=true;
        finish(msg);
    }
    synchronized void finish(String reason){
        if(ending)return;
        ending=true;
        boolean retain=(approved||resumable)&&prefs(this).getBoolean("recover",false);
        prefs(this).edit().putBoolean("wanted",false).putBoolean("recover",retain).apply();
        status="正在断开";browser=match="";
        if(tick!=null)tick.cancel(false);
        worker.execute(()->{
            if(engine!=null&&(!retain||approved))try{engine.encryptToPref("pending-pair","");}catch(Exception ignored){}
            if(engine!=null)try{engine.running(false);}catch(Exception ignored){}
            if(attached)Libtailscale.serviceDisconnect(this);
            Join cancelled=join;
            if(active==this){state=new JSONObject();status="未连接";error=reason;browser=match="";active=null;}
            stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();
            if(cancelled!=null&&!retain)cancelled.release();
        });
    }
    public void onRevoke(){resumable=true;finish("系统已撤销 VPN 授权，或其他 VPN 已启动。");}
    public void onDestroy(){if(!ending&&active==this){resumable=true;finish("");}super.onDestroy();}
}
