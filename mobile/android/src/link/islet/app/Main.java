package link.islet.app;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.*;
import android.os.*;
import android.text.*;
import android.view.*;
import android.widget.*;
import org.json.*;
import java.util.*;

public final class Main extends Activity {
    private int ink,muted,panel,bg,accent,tint,line;
    private LinearLayout page,bar;
    private ScrollView scroll;
    private EditText target,code;
    private Join request;
    private boolean pairing=true,asking,shown;
    private String last="",draft="";
    private JSONObject previous;
    private final Handler ui=new Handler(Looper.getMainLooper());
    int dp(int v){return Math.round(v*getResources().getDisplayMetrics().density);}
    int color(String light,String dark){return Color.parseColor((getResources().getConfiguration().uiMode&48)==32?dark:light);}
    GradientDrawable shape(int c,int r,boolean border){
        GradientDrawable d=new GradientDrawable();d.setColor(c);d.setCornerRadius(dp(r));
        if(border)d.setStroke(dp(1),line);return d;
    }
    LinearLayout stack(boolean row){
        LinearLayout l=new LinearLayout(this);
        l.setOrientation(row?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        if(row)l.setGravity(Gravity.CENTER_VERTICAL);
        return l;
    }
    void put(LinearLayout parent,View v,int top){
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.topMargin=dp(top);parent.addView(v,p);
    }
    void flex(LinearLayout l,View v){l.addView(v,new LinearLayout.LayoutParams(0,-2,1));}
    TextView text(String label,int size,int c,boolean bold){
        TextView t=new TextView(this);t.setText(label);t.setTextSize(size);t.setTextColor(c);
        if(bold)t.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        t.setLineSpacing(dp(2),1);return t;
    }
    Button button(String label,boolean primary,View.OnClickListener action){
        Button b=new Button(this);b.setAllCaps(false);b.setText(label);b.setMinWidth(0);b.setMinHeight(dp(48));
        b.setTextSize(15);b.setTextColor(primary?Color.WHITE:accent);
        b.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x22008880),shape(primary?0xff00766e:tint,13,false),null));
        b.setPadding(dp(13),dp(10),dp(13),dp(10));b.setOnClickListener(action);return b;
    }
    LinearLayout card(){
        LinearLayout c=stack(false);c.setBackground(shape(panel,19,true));c.setPadding(dp(18),dp(18),dp(18),dp(18));put(page,c,16);return c;
    }
    EditText entry(String hint){
        EditText e=new EditText(this);e.setSingleLine(true);e.setHint(hint);e.setTextSize(15);e.setTextColor(ink);e.setHintTextColor(muted);
        e.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        e.setImeOptions(android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        e.setBackground(shape(bg,11,true));e.setPadding(dp(12),dp(14),dp(12),dp(14));e.setMinHeight(dp(52));
        e.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);return e;
    }
    public void onCreate(Bundle saved){
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        bg=color("#F4F7F7","#101415");panel=color("#FFFFFF","#1B2022");line=color("#DBE5E6","#303B3D");
        ink=color("#13282B","#EFF5F5");muted=color("#506468","#ACBDBF");accent=color("#006861","#67DECB");tint=color("#DCF3EF","#143C39");
        LinearLayout root=stack(false);root.setBackgroundColor(bg);
        root.setOnApplyWindowInsetsListener((v,i)->{
            int h=Math.max(dp(19),(v.getWidth()-dp(540))/2);
            v.setPadding(h+i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),h+i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());
            return i.consumeSystemWindowInsets();
        });
        bar=stack(true);put(root,bar,14);
        ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.logo);bar.addView(logo,dp(36),dp(36));
        flex(bar,text("  IsletLink  ·  屿连",18,ink,true));
        bar.addView(button("设置",false,v->settings()));
        scroll=new ScrollView(this);root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        page=stack(false);scroll.addView(page);page.setPadding(0,dp(9),0,dp(30));
        setContentView(root);
        if(Tunnel.active==null&&Tunnel.prefs(this).getBoolean("wanted",false)&&VpnService.prepare(this)==null)start();
    }
    void probe(JSONObject node,String addr){
        Tunnel t=Tunnel.active;
        if(t==null||!t.tun||t.ending||t.engine==null)return;
        String dns=node.optString("DNSName","").replaceFirst("[.]$","");
        TextView result=text("正在检测私网路径…",15,ink,false);
        result.setPadding(dp(22),dp(14),dp(22),dp(14));
        AlertDialog.Builder b=new AlertDialog.Builder(this).setTitle(addr).setView(result).setPositiveButton("关闭",null);
        if(Join.HOST.matcher(dns).matches())b.setNeutralButton("浏览器验证 HTTPS",(dialog,w)->{
            if(t==Tunnel.active&&!t.ending&&t.tun){
                try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse("https://"+dns+"/")));}
                catch(ActivityNotFoundException ex){toast("未找到浏览器");}
            }
        });
        AlertDialog dialog=b.show();
        new Thread(()->{
            String message;
            try{
                JSONObject reply=t.engine.call("POST","ping?type=disco&ip="+Uri.encode(addr),null);
                if(!reply.optString("Err").isEmpty()||!reply.has("LatencySeconds"))throw new java.io.IOException();
                String route=reply.optInt("DERPRegionID")>0||!reply.optString("PeerRelay").isEmpty()?"中继":
                    reply.optString("Endpoint").isEmpty()?"路径未知":"直连";
                message="节点可达 · "+route+" · "+Math.round(reply.getDouble("LatencySeconds")*1000)+" ms";
            }catch(Exception ex){message="未收到探测回复，请检查对端和访问策略。";}
            String out=message;
            runOnUiThread(()->{
                if(!isDestroyed()&&dialog.isShowing())result.setText(t==Tunnel.active&&t.tun&&!t.ending?
                    out+"\n仅检测节点。业务可用性请通过实际服务验证。":"网络已变化，请重新检测。");
            });
        },"islet-probe").start();
    }
    String expiry(){
        try{
            java.time.Instant at=java.time.Instant.parse(Tunnel.prefs(this).getString("expiry",""));
            long ms=at.toEpochMilli()-System.currentTimeMillis();
            return ms<=0?"已到期，请重新登录":"剩余 "+(1+(ms-1)/86400000)+" 天 · "+at.atZone(java.time.ZoneId.systemDefault()).toLocalDate();
        }catch(Exception e){return "暂无到期信息";}
    }
    void settings(){
        String site=Tunnel.host(this);
        LinearLayout opts=stack(false);
        opts.setPadding(dp(20),0,dp(20),0);
        AlertDialog.Builder d=new AlertDialog.Builder(this).setTitle("设置").setView(opts)
            .setMessage("组网服务器\n"+(site.isEmpty()?"尚未接入":site)+"\n\n私网 DNS 随连接启用。仅接入私网，不接管公网流量。\n\nIsletLink · Android  0.26.0")
            .setPositiveButton("关闭",null).setNeutralButton("开源许可",(a,b)->{
                TextView t=text("",12,ink,false);t.setPadding(dp(18),dp(8),dp(18),dp(8));
                try(java.util.Scanner in=new java.util.Scanner(getAssets().open("NOTICE.txt"),"UTF-8")){t.setText(in.useDelimiter("\\A").next());}
                catch(Exception e){t.setText("许可文件读取失败");}
                ScrollView s=new ScrollView(this);s.addView(t);
                new AlertDialog.Builder(this).setTitle("开源许可").setView(s).setPositiveButton("关闭",null).show();
            });
        if(!site.isEmpty()&&Tunnel.active==null)d.setNegativeButton("重置本机",(a,b)->{
            AlertDialog dialog=new AlertDialog.Builder(this).setTitle("清除本机身份？")
                .setMessage("当前手机需重新注册。服务器记录仍会保留，请在主设备核对名称和地址后移除旧记录。仅在切换站点或移交设备时使用。")
                .setNegativeButton("取消",null).setPositiveButton("清除并退出",(x,y)->{
                    if(Tunnel.active==null)getSystemService(ActivityManager.class).clearApplicationUserData();
                }).create();dialog.show();
        });
        AlertDialog settings=d.create();
        put(opts,button("检查更新",false,v->{settings.dismiss();Updater.check(this);}),8);
        if(!site.isEmpty()&&Tunnel.prefs(this).getBoolean("registered",false)&&!Tunnel.prefs(this).getBoolean("recover",false)){
            put(opts,text("设备授权 · "+expiry(),14,muted,false),12);
            Button renew=button(Tunnel.active==null?"登录并续期":"断开连接后可登录续期",false,v->{
                if(Tunnel.active!=null)return;
                settings.dismiss();
                request=new Join(site,"",false);
                permit();
            });
            renew.setEnabled(Tunnel.active==null);put(opts,renew,6);
        }
        settings.show();
    }
    void toast(String msg){Toast.makeText(this,msg,Toast.LENGTH_SHORT).show();}
    void scan(){
        if(checkSelfPermission(android.Manifest.permission.CAMERA)!=0)requestPermissions(new String[]{android.Manifest.permission.CAMERA},5);
        else startActivityForResult(new Intent(this,Scan.class),5);
    }
    public void onRequestPermissionsResult(int id,String[] names,int[] result){
        super.onRequestPermissionsResult(id,names,result);
        if(id==5&&result.length>0&&result[0]==0)scan();else toast("可直接粘贴配对链接");
    }
    void form(){
        put(page,text("接入私有网络",27,ink,true),20);
        LinearLayout c=card(),tabs=stack(true);
        flex(tabs,button("主设备配对",pairing,v->mode(true)));
        tabs.addView(new View(this),dp(8),1);
        flex(tabs,button("账号登录",!pairing,v->mode(false)));put(c,tabs,0);
        put(c,text(pairing?"主设备编号或配对链接":"登录标识或组网域名",14,muted,true),22);
        target=entry(pairing?"编号@组网域名 或完整链接":"账号@组网域名");
        put(c,target,7);
        code=entry("8 位临时配对码");
        if(pairing){
            put(c,code,10);
            target.addTextChangedListener(new TextWatcher(){
                public void beforeTextChanged(CharSequence s,int i,int n,int a){}
                public void onTextChanged(CharSequence s,int i,int n,int a){}
                public void afterTextChanged(Editable s){code.setVisibility(Join.LINK.matcher(s.toString().trim()).matches()?View.GONE:View.VISIBLE);}
            });
            put(c,button("扫描配对二维码",false,v->scan()),10);
        }
        target.setText(draft.isEmpty()&&!pairing?Tunnel.host(this):draft);
        put(c,button(pairing?"请求配对":"继续登录",true,v->submit()),18);
        put(page,text(pairing?"在主设备上打开「添加设备」，生成配对码。可直接粘贴完整配对链接，无需另填临时码。":"登录会在系统浏览器中完成。确认设备注册后返回屿连。",14,muted,false),16);
    }
    void mode(boolean pair){if(pairing!=pair){pairing=pair;draft="";last="";render();}}
    void submit(){
        if(asking||Tunnel.active!=null)return;
        try{
            Join candidate=new Join(target.getText().toString(),code.getText().toString(),pairing);
            if(!Tunnel.host(this).isEmpty()&&!candidate.host.equals(Tunnel.host(this))){toast("请使用已绑定的组网域名，切换站点须先重置本机");return;}
            new AlertDialog.Builder(this).setTitle("确认组网服务器").setMessage(candidate.origin+"\n\n请核对域名。仅连接自己信任的服务器。")
                .setPositiveButton("继续",(d,w)->{request=candidate;permit();}).setNegativeButton("取消",null).show();
        }catch(Exception ex){toast(pairing?"请核对完整链接，或 9 位编号@域名 和配对码":"请填写组网域名或登录标识");}
    }
    void permit(){
        if(asking)return;
        Intent intent=VpnService.prepare(this);
        if(intent!=null){asking=true;startActivityForResult(intent,1);}else start();
    }
    void start(){
        try{
            Tunnel.pending=request;request=null;draft="";last="";
            startForegroundService(new Intent(this,Tunnel.class));
        }catch(Exception e){Tunnel.pending=null;toast("请允许屿连启动 VPN 服务");}
    }
    protected void onActivityResult(int id,int result,Intent intent){
        super.onActivityResult(id,result,intent);
        if(id==12){if(getPackageManager().canRequestPackageInstalls())Updater.install(this);else toast("未授权安装，已取消更新");return;}
        if(id==1){asking=false;if(result==RESULT_OK)start();else{request=null;toast("未授权 VPN，连接已取消");}}
        if(id==5&&result==RESULT_OK&&intent!=null){draft=intent.getStringExtra("link");last="";render();}
    }
    void browse(){
        String url=Tunnel.browser;
        if(url.isEmpty())return;
        try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)));}
        catch(ActivityNotFoundException e){toast("请安装可用的系统浏览器");}
    }
    void copy(String ip){
        getSystemService(android.content.ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("私网 IP",ip));
        if(Build.VERSION.SDK_INT<33)toast("已复制私网 IP");
    }
    static String ip(JSONObject n){
        JSONArray list=n.optJSONArray("TailscaleIPs");return list==null?"":list.optString(0);
    }
    void devices(JSONObject s){
        JSONObject self=s.optJSONObject("Self"),peers=s.optJSONObject("Peer");
        if(self==null)return;
        String own=ip(self);
        if(!own.isEmpty())put(page,button("本机  ·  "+own+"    复制",false,v->copy(own)),12);
        ArrayList<JSONObject> rows=new ArrayList<>();
        if(peers!=null)for(Iterator<String> keys=peers.keys();keys.hasNext();){
            JSONObject n=peers.optJSONObject(keys.next());
            if(n!=null&&n.optBoolean("InNetworkMap",true)&&!ip(n).isEmpty())rows.add(n);
        }
        Collections.sort(rows,(a,b)->Boolean.compare(b.optBoolean("Online"),a.optBoolean("Online")));
        put(page,text("网络设备   "+rows.size(),17,ink,true),25);
        if(rows.isEmpty()){put(page,text("暂无可见设备",14,muted,false),12);return;}
        LinearLayout list=card();
        for(JSONObject n:rows){
            String addr=ip(n);
            if(list.getChildCount()>0){View divider=new View(this);divider.setBackgroundColor(line);list.addView(divider,-1,1);}
            LinearLayout row=stack(true),name=stack(false);
            row.setPadding(0,dp(13),0,dp(13));flex(row,name);
            String label=n.optString("DNSName","").split("\\.",2)[0];
            put(name,text(label.isEmpty()?n.optString("HostName","设备"):label,16,ink,true),0);
            put(name,text(addr+"  ·  "+n.optString("OS",""),13,muted,false),3);
            boolean online=n.optBoolean("Online");
            row.addView(text(online?"● 在线":"○ 离线",13,online?accent:muted,false));
            row.setOnClickListener(v->copy(addr));row.setContentDescription(label+"，"+addr+"，"+(online?"在线":"离线")+"，点按复制 IP");
            Button probe=button("检测",false,v->probe(n,addr));
            row.addView(probe);
            put(list,row,0);
        }
        put(page,text("点按设备复制私网 IP",13,muted,false),10);
    }
    void render(){
        Tunnel t=Tunnel.active;
        boolean recovery=Tunnel.prefs(this).getBoolean("recover",false);
        boolean connected=Tunnel.prefs(this).getBoolean("registered",false)||recovery;
        JSONObject s=Tunnel.state;
        String key=(t!=null?"active":"idle")+connected+recovery+Tunnel.match+Tunnel.browser+Tunnel.status+Tunnel.error;
        if(key.equals(last)&&previous==s)return;
        int position=key.equals(last)?scroll.getScrollY():0;
        previous=s;last=key;
        page.removeAllViews();
        if(t==null&&!connected)form();
        else{
            target=code=null;draft="";
            LinearLayout c=card();
            put(c,text(t==null?"未连接":Tunnel.status,25,ink,true),0);
            put(c,text(Tunnel.host(this),14,muted,false),5);
            if(!Tunnel.match.isEmpty()){
                TextView m=text(Tunnel.match,36,accent,true);m.setLetterSpacing(.14f);put(c,m,15);
                put(c,text("请在主设备上输入这六位数字并批准。",14,muted,false),5);
            }
            if(!Tunnel.browser.isEmpty()&&t!=null){
                put(c,button("打开登录页面",false,v->browse()),16);
                if(!t.opened&&shown){t.opened=true;browse();}
            }
            Button action=button(t==null?(recovery?"恢复连接":"连接"):connected&&!recovery?"断开连接":"取消接入",t==null,v->{
                if(t==null)permit();else t.finish("");
            });
            action.setEnabled(t==null||!t.ending);
            put(c,action,18);
            if(t!=null)devices(s);
            else if(recovery){
                put(c,text("上次接入尚未确认，先检查已有身份，避免重复注册。",14,muted,false),10);
                put(c,button("放弃恢复",false,v->{
                    new AlertDialog.Builder(this).setMessage("将停止恢复。若已注册，请先在主设备核对记录。")
                        .setNegativeButton("返回",null).setPositiveButton("放弃恢复",(d,w)->{
                            if(Tunnel.active==null){
                                Tunnel.abandon(this);last="";render();
                            }
                        }).show();
                }),10);
            }
        }
        if(!Tunnel.error.isEmpty())put(page,text(Tunnel.error,15,color("#A33229","#FF988D"),false),14);
        scroll.post(()->scroll.scrollTo(0,position));
    }
    final Runnable refresh=new Runnable(){public void run(){render();ui.postDelayed(this,650);}};
    protected void onResume(){super.onResume();shown=Tunnel.foreground=true;refresh.run();}
    protected void onPause(){ui.removeCallbacks(refresh);shown=Tunnel.foreground=false;super.onPause();}
}
