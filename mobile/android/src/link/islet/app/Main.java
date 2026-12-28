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
    int ink,muted;
    private int panel,bg,accent,tint,line;
    private LinearLayout page,bar;
    private ScrollView scroll;
    private EditText target;
    private Join request;
    private boolean pairing=true,asking,shown;
    private String last="",draft="";
    private boolean restoringForm;
    // A configuration change must not persist a pairing code or submit it twice.
    private static final class TransientForm {
        final String text;
        final Join request;
        final boolean asking;
        TransientForm(Main main){
            text=main.target==null?main.draft:main.target.getText().toString();
            request=main.request;
            asking=main.asking;
        }
    }
    @Override public Object onRetainNonConfigurationInstance(){return new TransientForm(this);}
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
    @Override protected void attachBaseContext(Context base){
        super.attachBaseContext(AppLanguage.localized(base));
    }
    public void onCreate(Bundle saved){
        super.onCreate(saved);
        Object retained=getLastNonConfigurationInstance();
        if(retained instanceof TransientForm){
            TransientForm form=(TransientForm)retained;
            draft=form.text;request=form.request;asking=form.asking;restoringForm=true;
        }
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
        TextView title=text(getString(R.string.masthead),18,ink,true);
        title.setPadding(dp(10),0,dp(6),0);flex(bar,title);
        bar.addView(button(getString(R.string.settings),false,v->settings()));
        scroll=new ScrollView(this);root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        page=stack(false);scroll.addView(page);page.setPadding(0,dp(9),0,dp(30));
        setContentView(root);
        if(retained==null&&Tunnel.active==null&&Tunnel.prefs(this).getBoolean("wanted",false)&&VpnService.prepare(this)==null)start();
    }
    void probe(JSONObject node,String addr){
        Tunnel t=Tunnel.active;
        if(t==null||!t.tun||t.ending||t.engine==null)return;
        String dns=node.optString("DNSName","").replaceFirst("[.]$","");
        TextView result=text(getString(R.string.checking_route),15,ink,false);
        result.setPadding(dp(22),dp(14),dp(22),dp(14));
        AlertDialog.Builder b=new AlertDialog.Builder(this).setTitle(addr).setView(result).setPositiveButton(getString(R.string.close),null);
        if(Join.HOST.matcher(dns).matches())b.setNeutralButton(getString(R.string.test_https),(dialog,w)->{
            if(t==Tunnel.active&&!t.ending&&t.tun){
                try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse("https://"+dns+"/")));}
                catch(ActivityNotFoundException ex){toast(getString(R.string.no_browser));}
            }
        });
        AlertDialog dialog=b.show();
        new Thread(()->{
            String message;
            try{
                JSONObject reply=t.engine.call("POST","ping?type=disco&ip="+Uri.encode(addr),null);
                if(!reply.optString("Err").isEmpty()||!reply.has("LatencySeconds"))throw new java.io.IOException();
                String route=reply.optInt("DERPRegionID")>0||!reply.optString("PeerRelay").isEmpty()?getString(R.string.relay):
                    reply.optString("Endpoint").isEmpty()?getString(R.string.unknown_path):getString(R.string.direct);
                message=getString(R.string.probe_ok,route,Math.round(reply.getDouble("LatencySeconds")*1000));
            }catch(Exception ex){message=getString(R.string.probe_failed);}
            String out=message;
            runOnUiThread(()->{
                if(!isDestroyed()&&dialog.isShowing())result.setText(t==Tunnel.active&&t.tun&&!t.ending?
                    getString(R.string.probe_scope,out):getString(R.string.network_changed));
            });
        },"islet-probe").start();
    }
    String expiry(){
        try{
            java.time.Instant at=java.time.Instant.parse(Tunnel.prefs(this).getString("expiry",""));
            long ms=at.toEpochMilli()-System.currentTimeMillis();
            if(ms<=0)return getString(R.string.expired);
            int days=Math.toIntExact(1+(ms-1)/86400000);
            String date=java.time.format.DateTimeFormatter.ofLocalizedDate(java.time.format.FormatStyle.MEDIUM)
                    .withLocale(getResources().getConfiguration().getLocales().get(0))
                    .format(at.atZone(java.time.ZoneId.systemDefault()).toLocalDate());
            return getResources().getQuantityString(R.plurals.days_remaining,days,days,date);
        }catch(Exception e){return getString(R.string.expiry_unknown);}
    }
    void systemVPN(){
        try{startActivity(new Intent(android.provider.Settings.ACTION_VPN_SETTINGS));}
        catch(ActivityNotFoundException ex){toast(getString(R.string.open_vpn));}
    }
    void settings(){
        String site=Tunnel.host(this);
        LinearLayout opts=stack(false);
        opts.setPadding(dp(20),dp(10),dp(20),dp(12));
        ScrollView scroller=new ScrollView(this);scroller.addView(opts);
        String version="";
        try{version=getPackageManager().getPackageInfo(getPackageName(),0).versionName;}
        catch(android.content.pm.PackageManager.NameNotFoundException ignored){}
        put(opts,text(getString(R.string.about_site,site.isEmpty()?getString(R.string.not_joined):site,version),14,muted,false),0);
        AlertDialog.Builder d=new AlertDialog.Builder(this).setTitle(getString(R.string.settings)).setView(scroller)
            .setPositiveButton(getString(R.string.close),null).setNeutralButton(getString(R.string.licenses),(a,b)->{
                TextView t=text("",12,ink,false);t.setPadding(dp(18),dp(8),dp(18),dp(8));
                try(java.util.Scanner in=new java.util.Scanner(getAssets().open("NOTICE.txt"),"UTF-8")){t.setText(in.useDelimiter("\\A").next());}
                catch(Exception e){t.setText(getString(R.string.license_error));}
                ScrollView s=new ScrollView(this);s.addView(t);
                new AlertDialog.Builder(this).setTitle(getString(R.string.licenses)).setView(s).setPositiveButton(getString(R.string.close),null).show();
            });
        if(!site.isEmpty()&&Tunnel.active==null)d.setNegativeButton(getString(R.string.reset),(a,b)->{
            AlertDialog dialog=new AlertDialog.Builder(this).setTitle(getString(R.string.reset_title))
                .setMessage(getString(R.string.reset_detail))
                .setNegativeButton(getString(R.string.cancel),null).setPositiveButton(getString(R.string.reset_confirm),(x,y)->{
                    if(Tunnel.active==null)getSystemService(ActivityManager.class).clearApplicationUserData();
                }).create();dialog.show();
        });
        AlertDialog settings=d.create();
        String lang=AppLanguage.choices(this)[AppLanguage.index(this)];
        put(opts,button(getString(R.string.language_current,lang),false,v->{
            settings.dismiss();AppLanguage.choose(this);
        }),12);
        put(opts,button(getString(R.string.update_check),false,v->{settings.dismiss();Updater.check(this);}),8);
        if(!site.isEmpty()&&Tunnel.prefs(this).getBoolean("registered",false)&&!Tunnel.prefs(this).getBoolean("recover",false)){
            put(opts,text(getString(R.string.authorization,expiry()),14,muted,false),12);
            if(Build.VERSION.SDK_INT>=29)put(opts,button(getString(R.string.always_on),false,v->{
                settings.dismiss();
                new AlertDialog.Builder(this).setTitle(getString(R.string.restore_title))
                    .setMessage(getString(R.string.restore_body))
                    .setPositiveButton(getString(R.string.open_settings),(a,b)->systemVPN()).setNegativeButton(getString(R.string.cancel),null).show();
            }),8);
            Button renew=button(Tunnel.active==null?getString(R.string.renew):getString(R.string.renew_disconnect),false,v->{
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
        if(id==5&&result.length>0&&result[0]==0)scan();else toast(getString(R.string.paste_code));
    }
    void form(){
        put(page,text(getString(R.string.join),27,ink,true),20);
        LinearLayout c=card();
        put(c,button(getString(R.string.scan_code),true,v->scan()),0);
        put(c,text(getString(R.string.code_label),14,muted,true),20);
        target=entry(getString(R.string.code_hint));
        put(c,target,7);
        Button action=button(getString(R.string.next),false,v->submit());
        put(c,action,16);
        target.addTextChangedListener(new TextWatcher(){
            public void beforeTextChanged(CharSequence s,int i,int n,int a){}
            public void onTextChanged(CharSequence s,int i,int n,int a){}
            public void afterTextChanged(Editable s){
                String value=s.toString().trim();
                boolean group=Join.GROUP.matcher(value).matches()||Join.LINK.matcher(value).matches();
                pairing=group||value.contains("/")&&!value.startsWith("https://");
                if(group&&!restoringForm){
                    EditText current=target;
                    current.post(()->{
                        if(target==current&&current.getText().toString().trim().equals(value)&&!asking&&Tunnel.active==null)submit();
                    });
                }
                action.setText(pairing?getString(R.string.request_pair):value.isEmpty()?getString(R.string.next):getString(R.string.continue_login));
                action.setEnabled(!value.isEmpty());
            }
        });
        target.setText(draft);target.setSelection(target.length());restoringForm=false;
        put(page,text(getString(R.string.join_help),14,muted,false),16);
    }
    void submit(){
        if(asking||Tunnel.active!=null)return;
        try{

            Join candidate=new Join(target.getText().toString(),"",pairing);
            if(!Tunnel.host(this).isEmpty()&&!candidate.host.equals(Tunnel.host(this))){toast(getString(R.string.site_bound));return;}
            if(pairing){draft="";request=candidate;permit();return;}
            new AlertDialog.Builder(this).setTitle(getString(R.string.confirm_server)).setMessage(getString(R.string.confirm_domain,candidate.origin))
                .setPositiveButton(getString(R.string.next),(d,w)->{request=candidate;permit();}).setNegativeButton(getString(R.string.cancel),null).show();
        }catch(Exception ex){toast(pairing?getString(R.string.full_code):getString(R.string.enter_domain));}
    }
    void permit(){
        if(asking)return;
        Intent intent=VpnService.prepare(this);
        if(intent!=null){asking=true;startActivityForResult(intent,1);}else start();
    }
    void start(){
        try{
            Tunnel.pending=request;request=null;draft="";last="";
            startForegroundService(new Intent(this,Tunnel.class).setAction(Tunnel.START));
        }catch(Exception e){Tunnel.pending=null;toast(getString(R.string.allow_vpn));}
    }
    protected void onActivityResult(int id,int result,Intent intent){
        super.onActivityResult(id,result,intent);
        if(id==12){if(getPackageManager().canRequestPackageInstalls())Updater.install(this);else toast(getString(R.string.install_canceled));return;}
        if(id==1){asking=false;if(result==RESULT_OK)start();else{request=null;toast(getString(R.string.vpn_canceled));}}
        if(id==5&&result==RESULT_OK&&intent!=null){draft=intent.getStringExtra("link");last="";render();}
    }
    void browse(){
        String url=Tunnel.browser;
        if(url.isEmpty())return;
        try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)));}
        catch(ActivityNotFoundException e){toast(getString(R.string.install_browser));}
    }
    void copy(String ip){copy(ip,getString(R.string.private_ip));}
    void copy(String ip,String kind){
        getSystemService(android.content.ClipboardManager.class).setPrimaryClip(ClipData.newPlainText(kind,ip));
        if(Build.VERSION.SDK_INT<33)toast(getString(R.string.copied,kind));
    }
    static String ip(JSONObject n){
        JSONArray list=n.optJSONArray("TailscaleIPs");return list==null?"":list.optString(0);
    }
    void devices(JSONObject s){
        JSONObject self=s.optJSONObject("Self"),peers=s.optJSONObject("Peer");
        if(self==null)return;
        String own=ip(self);
        if(!own.isEmpty())put(page,button(getString(R.string.own_address,own),false,v->copy(own)),12);
        Tunnel current=Tunnel.active;
        if(current!=null&&current.tun&&!current.ending&&current.engine!=null&&self.optBoolean("Online")&&
           current.engine.store.contains("directory-reader")){
            put(page,button(getString(R.string.services),false,v->new ServiceList(this,current)),10);
        }
        ArrayList<JSONObject> rows=new ArrayList<>();
        if(peers!=null)for(Iterator<String> keys=peers.keys();keys.hasNext();){
            JSONObject n=peers.optJSONObject(keys.next());
            if(n!=null&&n.optBoolean("InNetworkMap",true)&&!ip(n).isEmpty())rows.add(n);
        }
        Collections.sort(rows,(a,b)->Boolean.compare(b.optBoolean("Online"),a.optBoolean("Online")));
        put(page,text(getString(R.string.device_count,rows.size()),17,ink,true),25);
        if(rows.isEmpty()){put(page,text(getString(R.string.no_devices),14,muted,false),12);return;}
        LinearLayout list=card();
        for(JSONObject n:rows){
            String addr=ip(n);
            if(list.getChildCount()>0){View divider=new View(this);divider.setBackgroundColor(line);list.addView(divider,-1,1);}
            LinearLayout row=stack(true),name=stack(false);
            row.setPadding(0,dp(13),0,dp(13));flex(row,name);
            String label=n.optString("DNSName","").split("\\.",2)[0];
            if(label.isEmpty())label=n.optString("HostName",getString(R.string.device));
            put(name,text(label,16,ink,true),0);
            put(name,text(addr+"  ·  "+n.optString("OS",""),13,muted,false),3);
            boolean online=n.optBoolean("Online");
            row.addView(text(online?getString(R.string.online_dot):getString(R.string.offline_dot),13,online?accent:muted,false));
            row.setOnClickListener(v->copy(addr));row.setContentDescription(getString(R.string.copy_address_accessible,label,addr,online?getString(R.string.online):getString(R.string.offline)));
            Button probe=button(getString(R.string.test_device),false,v->probe(n,addr));
            row.addView(probe);
            put(list,row,0);
        }
        put(page,text(getString(R.string.copy_device_hint),13,muted,false),10);
    }
    void render(){
        Tunnel t=Tunnel.active;
        boolean recovery=Tunnel.prefs(this).getBoolean("recover",false);
        boolean connected=Tunnel.prefs(this).getBoolean("registered",false)||recovery;
        JSONObject s=Tunnel.state;
        String key=(t!=null?"active":"idle")+connected+recovery+Tunnel.match+Tunnel.browser+Tunnel.status+":"+Tunnel.error+(t!=null&&t.managed());
        if(key.equals(last)&&previous==s)return;
        int position=key.equals(last)?scroll.getScrollY():0;
        previous=s;last=key;
        page.removeAllViews();
        if(t==null&&!connected)form();
        else{
            target=null;draft="";
            LinearLayout c=card();
            put(c,text(getString(t==null?R.string.disconnected:Tunnel.status),25,ink,true),0);
            put(c,text(Tunnel.host(this),14,muted,false),5);
            if(!Tunnel.browser.isEmpty()&&t!=null){
                put(c,button(getString(R.string.open_login),false,v->browse()),16);
                if(!t.opened&&shown){t.opened=true;browse();}
            }
            boolean managed=t!=null&&t.managed();
            Button action=button(managed?getString(R.string.manage_vpn):t==null?(recovery?getString(R.string.recover):getString(R.string.connect)):connected&&!recovery?getString(R.string.disconnect):getString(R.string.cancel_join),t==null,v->{
                if(t==null)permit();else if(t.managed())systemVPN();else t.finish(0);
            });
            action.setEnabled(t==null||!t.ending);
            put(c,action,18);
            if(t!=null)devices(s);
            else if(recovery){
                put(c,text(getString(R.string.recovery_detail),14,muted,false),10);
                put(c,button(getString(R.string.stop_recovery),false,v->{
                    new AlertDialog.Builder(this).setMessage(getString(R.string.stop_recovery_detail))
                        .setNegativeButton(getString(R.string.back),null).setPositiveButton(getString(R.string.stop_recovery),(d,w)->{
                            if(Tunnel.active==null){
                                Tunnel.abandon(this);last="";render();
                            }
                        }).show();
                }),10);
            }
        }
        int error=Tunnel.error;
        if(error!=0)put(page,text(getString(error),15,color("#A33229","#FF988D"),false),14);
        scroll.post(()->scroll.scrollTo(0,position));
    }
    final Runnable refresh=new Runnable(){public void run(){render();ui.postDelayed(this,650);}};
    protected void onResume(){super.onResume();shown=Tunnel.foreground=true;refresh.run();}
    protected void onPause(){ui.removeCallbacks(refresh);shown=Tunnel.foreground=false;super.onPause();}
}
