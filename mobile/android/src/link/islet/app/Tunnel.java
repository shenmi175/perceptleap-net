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
    static final String START="link.islet.app.START";
    static final String STOP="link.islet.app.STOP";
    static final ScheduledExecutorService worker=Executors.newSingleThreadScheduledExecutor();
    static volatile Tunnel active;
    static volatile String match="",browser="";
    // Resource IDs are process-local presentation state, never persisted or sent.
    static volatile int status=R.string.disconnected,error;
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
    static boolean dns(Context c){return prefs(c).getBoolean("dns",true);}
    static volatile boolean dnsBusy;
    static void setDns(Context context,boolean enabled,java.util.function.Consumer<Boolean> complete){
        Context app=context.getApplicationContext();
        if(dnsBusy){complete.accept(false);return;}
        final Tunnel original=active;
        dnsBusy=true;
        worker.execute(()->{
            boolean changed=false;
            try{
                if(active!=original)throw new IOException("changed");
                if(original!=null){
                    if(original.engine==null||!original.tun||original.ending)throw new IOException("offline");
                    original.engine.setDns(enabled);
                }
                prefs(app).edit().putBoolean("dns",enabled).apply();
                changed=true;
            }catch(Exception ignored){}
            final boolean ok=changed;
            new android.os.Handler(android.os.Looper.getMainLooper()).post(()->{
                dnsBusy=false;complete.accept(ok);
            });
        });
    }
    static String host(Context c){return prefs(c).getString("host","");}
    final String uid=UUID.randomUUID().toString();
    volatile boolean ending,tun;
    boolean attached,approved,opened,restoring;
    volatile boolean resumable;
    int pollFailures,readFailures;
    boolean managed(){return Build.VERSION.SDK_INT>=29&&isAlwaysOn();}
    long deadline,started;
    String authId;
    private int lastStatus;
    Join join;
    Engine engine;
    ScheduledFuture<?> tick;

    public String id(){return uid;}
    public VPNServiceBuilder newBuilder(){
        final Builder b=new Builder().setSession(AppLanguage.localized(this).getString(R.string.brand)).setConfigureIntent(open())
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
    public void disconnectVPN(){finish(R.string.tunnel_error);}
    private PendingIntent open(){
        return PendingIntent.getActivity(this,1,new Intent(this,Main.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE);
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration config){
        super.onConfigurationChanged(config);
        refreshLanguage();
    }
    synchronized void refreshLanguage(){
        if(!ending&&active==this&&lastStatus!=0)publish();
    }
    private synchronized void show(int message){
        if(ending||active!=this||message==lastStatus)return;
        status=lastStatus=message;
        publish();
    }
    private void publish(){
        Context ui=AppLanguage.localized(this);
        NotificationManager nm=getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("network",ui.getString(R.string.channel),NotificationManager.IMPORTANCE_LOW));
        PendingIntent stop=PendingIntent.getService(this,2,new Intent(this,Tunnel.class).setAction(STOP),PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder n=new Notification.Builder(this,"network").setSmallIcon(R.drawable.notification)
            .setContentTitle(ui.getString(R.string.brand)).setContentText(ui.getString(lastStatus)).setContentIntent(open()).setOngoing(true)
            .setOnlyAlertOnce(true);
        if(!managed())n.addAction(new Notification.Action.Builder(null,ui.getString(R.string.stop_vpn),stop).build());
        startForeground(8,n.build());
    }
    public int onStartCommand(Intent intent,int flags,int startId){
        if(intent!=null&&STOP.equals(intent.getAction())){if(managed())return START_STICKY;finish(0);return START_NOT_STICKY;}
        if(active==this)return START_STICKY;
        join=pending;pending=null;
        boolean user=intent!=null&&START.equals(intent.getAction());
        SharedPreferences p=prefs(this);
        if(!ConnectionPlan.start(join!=null,p.getBoolean("registered",false),p.getBoolean("wanted",false),
                p.getBoolean("recover",false),user,managed())){stopSelf();return START_NOT_STICKY;}
        error=0;browser=match="";state=new JSONObject();
        active=this;started=System.currentTimeMillis();
        show(R.string.connecting);
        worker.execute(()->{
            try{
                go.Seq.setContext(getApplicationContext());
                String saved=host(this);
                boolean enrollment=join!=null;
                if(enrollment){
                    if(!saved.isEmpty()&&!saved.equals(join.host))throw new IOException("site");
                    show(R.string.verifying_server);
                    join.discover(prefs(this).getString("pin",""));
                    if(ending)return;
                    if(!prefs(this).edit().putString("host",join.host).putString("pin",join.pin).commit())throw new IOException("disk");
                    saved=join.host;
                }
                if(saved.isEmpty())throw new IOException("site");
                if(ending)return;
                show(R.string.starting_network);
                engine=Engine.get(this,saved);
                restoring=!enrollment&&prefs(this).getBoolean("recover",false);
                if(restoring){
                    String savedClaim=engine.decryptFromPref("pending-pair");
                    if(!savedClaim.isEmpty()){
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
                        show(R.string.verifying_code);
                        join.send("reserve","","");
                        join.checkpoint(engine,null);
                    }
                    deadline=join.pairing()?join.expires:System.currentTimeMillis()+300000;
                    if(!ending){
                        if(!prefs(this).edit().putBoolean("recover",true).commit())throw new IOException("disk");
                        engine.login(dns(this));
                    }
                }else engine.running(true,dns(this));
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
            JSONObject s;
            try{s=engine.status();readFailures=0;}
            catch(Exception failure){
                if(!ConnectionPlan.retry(prefs(this).getBoolean("registered",false),join!=null,ending,state.optString("BackendState")))throw failure;
                state=new JSONObject();
                show(R.string.restoring_network);
                schedule(ConnectionPlan.seconds(++readFailures));return;
            }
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
                    show(R.string.requesting_approval);
                    join.checkpoint(engine,authId);
                    JSONObject result;
                    try{result=join.send("attach",authId,engine.getDeviceName());}
                    catch(java.net.SocketException | java.net.SocketTimeoutException | java.net.UnknownHostException ex){
                        show(R.string.verifying_pair);schedule(2);return;
                    }
                    if(ending)return;
                    match=result.getString("match");
                    if(!match.matches("[0-9]{6}"))throw new IOException("service");
                    show(R.string.awaiting_approval);
                }else if(authId!=null){
                    JSONObject r;
                    try{
                        r=join.send("poll","","");
                        pollFailures=0;
                    }catch(java.net.SocketException | java.net.SocketTimeoutException | java.net.UnknownHostException transientFailure){
                        pollFailures++;
                        show(R.string.retrying_pair);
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
                        show(R.string.awaiting_approval);
                    }
                    if("rejected".equals(result))throw new IOException("rejected");
                    if("failed".equals(result))throw new IOException("failed");
                    if("approved".equals(result)){
                        approved=true;match="";join.accept(engine);deadline=now+60000;show(R.string.joining);
                    }
                }else show(R.string.registering);
            }else if(join!=null&&!join.pairing()&&valid(s.optString("AuthURL"))&&!"Running".equals(phase)){
                browser=s.getString("AuthURL");
                show(R.string.browser_login);
            }else if(join==null&&("NeedsLogin".equals(phase)||"NeedsMachineAuth".equals(phase))&&now-started>12000&&engine.physical!=null){
                if(restoring&&now-started<45000){show(R.string.checking_identity);schedule(3);return;}
                prefs(this).edit().putBoolean("recover",false).apply();
                prefs(this).edit().putBoolean("registered",false).apply();
                throw new IOException("login");
            }
            if("Running".equals(phase)&&tun&&(join==null||!join.pairing()||approved)){
                if(join!=null){if(join.pairing())join.accept(engine);join.ticket=null;join.release();join=null;}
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
                show(engine.physical==null?R.string.waiting_network:self!=null&&self.optBoolean("Online")?R.string.connected:R.string.syncing);
            }else if(join==null){
                state=new JSONObject();
                show(engine.physical==null?R.string.waiting_network:now-started>45000?R.string.recovering:R.string.connecting);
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
        int msg;
        switch(String.valueOf(e.getMessage())){
            case "trust":case "site":msg=R.string.site_error;break;
            case "first":msg=R.string.first_device;break;
            case "denied":case "code":msg=R.string.code_error;break;
            case "proof":msg=R.string.proof_error;break;
            case "limit":msg=R.string.limit_error;break;
            case "ended":msg=R.string.pairing_ended;break;
            case "expired":msg=R.string.join_timeout;break;
            case "waiting":case "uncertain":msg=R.string.registration_unknown;break;
            case "forbidden":msg=R.string.unsupported_pair;break;
            case "rejected":msg=R.string.rejected;break;
            case "login":msg=R.string.login_required;break;
            case "service":msg=R.string.service_error;break;
            default:msg=R.string.connection_error;
        }
        if(e instanceof java.net.UnknownHostException)msg=R.string.dns_error;
        else if(e instanceof java.net.SocketTimeoutException)msg=R.string.request_timeout;
        resumable=e instanceof java.net.SocketException||e instanceof java.net.UnknownHostException||
            e instanceof java.net.SocketTimeoutException;
        if("uncertain".equals(e.getMessage())||("ended".equals(e.getMessage())&&authId!=null))approved=true;
        finish(msg);
    }
    synchronized void finish(int reason){
        if(ending)return;
        ending=true;
        boolean retain=(approved||resumable)&&prefs(this).getBoolean("recover",false);
        prefs(this).edit().putBoolean("wanted",false).putBoolean("recover",retain).apply();
        status=R.string.disconnecting;browser=match="";
        if(tick!=null)tick.cancel(false);
        worker.execute(()->{
            if(engine!=null&&(!retain||approved))try{engine.encryptToPref("pending-pair","");}catch(Exception ignored){}
            if(engine!=null)try{engine.running(false,dns(this));}catch(Exception ignored){}
            if(attached)Libtailscale.serviceDisconnect(this);
            Join cancelled=join;
            if(active==this){state=new JSONObject();status=R.string.disconnected;error=reason;browser=match="";active=null;}
            stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();
            if(cancelled!=null&&!retain)cancelled.release();
        });
    }
    public void onRevoke(){resumable=true;finish(R.string.revoked);}
    public void onDestroy(){if(!ending&&active==this){resumable=true;finish(0);}super.onDestroy();}
}
