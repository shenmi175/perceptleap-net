package link.islet.app;

import android.app.*;
import android.content.*;
import android.graphics.Color;
import android.net.*;
import android.os.*;
import android.view.*;
import android.view.inputmethod.InputMethodManager;
import android.widget.*;
import org.json.JSONObject;

/** The activity owns navigation. VPN, pairing and update work outlive a page. */
public final class Main extends AppUi {
    enum Page {
        HOME(R.string.network,R.drawable.ic_hub), DEVICES(R.string.devices,R.drawable.ic_devices),
        SERVICES(R.string.services_tab,R.drawable.ic_apps), SETTINGS(R.string.settings,R.drawable.ic_settings),
        DEVICE(R.string.device_details,0), UPDATE(R.string.software_update,0),
        HEALTH(R.string.network_details,0), LICENSES(R.string.licenses,0);
        final int title,icon;
        Page(int title,int icon){this.title=title;this.icon=icon;}
    }
    private static final int VPN=1,SCAN=5,INSTALL_PERMISSION=12,NOTIFY=14;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final Runnable refresh=new Runnable(){public void run(){
        render(false);ui.postDelayed(this,500);
    }};
    private ScrollView scroll;
    private LinearLayout bar,nav;
    private final int[] positions=new int[Page.values().length];
    Page current=Page.HOME,deviceParent=Page.DEVICES;
    boolean shown;
    private boolean asking,starting;
    private long startDeadline;
    private Join request;
    String draft="",selectedId="",query="";
    int filter;
    private String last="";
    private JSONObject previous;
    NetworkView network;
    final Traffic traffic=new Traffic();
    private final HomePage home=new HomePage(this);
    private final DevicesPage devices=new DevicesPage(this);
    private final SettingsPage settings=new SettingsPage(this);
    private final UpdatePage updates=new UpdatePage(this);
    private final ServiceList services=new ServiceList(this);
    private Object backCallback;
    private View updateDot;
    private LinearLayout settingsTab;
    private long nextAutoCheck;
    private void updateIndicator(){
        if(updateDot==null)return;
        boolean show=Updater.state().offered();
        if((updateDot.getVisibility()==View.VISIBLE)==show)return;
        updateDot.setVisibility(show?View.VISIBLE:View.INVISIBLE);
        settingsTab.setContentDescription(tr(show?R.string.settings_update:R.string.settings));
    }

    // Never put a pairing link, account, device ID or search query in a Bundle.
    private static final class Retained {
        final Join request;
        final boolean asking,starting;
        final long startDeadline;
        final String draft,query,selected;
        final Page page,parent;
        final int filter;
        final int[] positions;
        Retained(Main a){
            startDeadline=a.startDeadline;
            request=a.request;asking=a.asking;starting=a.starting;draft=a.draft;query=a.query;
            selected=a.selectedId;page=a.current;parent=a.deviceParent;filter=a.filter;
            positions=a.positions.clone();positions[page.ordinal()]=a.scroll.getScrollY();
        }
        void restore(Main a){
            a.startDeadline=startDeadline;
            a.request=request;a.asking=asking;a.starting=starting;a.draft=draft;a.query=query;
            a.selectedId=selected;a.current=page;a.deviceParent=parent;a.filter=filter;
            System.arraycopy(positions,0,a.positions,0,positions.length);
        }
    }
    @Override public Object onRetainNonConfigurationInstance(){return new Retained(this);}
    @Override protected void onSaveInstanceState(Bundle b){
        b.putInt("tab",current==Page.DEVICE?deviceParent.ordinal():current.ordinal());
        super.onSaveInstanceState(b);
    }
    @Override protected void onCreate(Bundle saved){
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        palette();
        Object retained=getLastNonConfigurationInstance();
        if(retained instanceof Retained)((Retained)retained).restore(this);
        else if(saved!=null){
            int index=saved.getInt("tab");
            if(index>=0&&index<Page.values().length)current=Page.values()[index];
        }
        LinearLayout root=stack(false);root.setBackgroundColor(bg);
        bar=stack(true);bar.setMinimumHeight(dp(64));put(root,bar,0);
        scroll=new ScrollView(this);scroll.setSaveEnabled(false);scroll.setScrollBarStyle(View.SCROLLBARS_OUTSIDE_OVERLAY);
        scroll.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        root.addView(scroll,new LinearLayout.LayoutParams(MATCH,0,1));
        page=stack(false);page.setPadding(0,0,0,dp(24));scroll.addView(page);
        View rule=new View(this);rule.setBackgroundColor(line);root.addView(rule,MATCH,1);
        nav=stack(true);nav.setBackgroundColor(panel);put(root,nav,0);
        root.setOnApplyWindowInsetsListener((v,i)->{
            int left=0,right=0,top=0,bottom=0;
            if(Build.VERSION.SDK_INT>=30){
                android.graphics.Insets in=i.getInsets(WindowInsets.Type.systemBars()|
                        WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                left=in.left;right=in.right;top=in.top;bottom=in.bottom;
            }
            v.setPadding(left,top,right,bottom);
            return Build.VERSION.SDK_INT>=30?WindowInsets.CONSUMED:i;
        });
        root.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,orr,ob)->{
            int width=r-l-v.getPaddingLeft()-v.getPaddingRight();
            int h=Math.max(dp(width<dp(350)?14:18),(width-dp(560))/2);
            if(scroll.getPaddingLeft()!=h){
                scroll.setPadding(h,0,h,0);bar.setPadding(h,0,h,0);
                nav.setPadding(Math.max(0,h-dp(14)),dp(4),Math.max(0,h-dp(14)),dp(5));
            }
        });
        setContentView(root);
        systemBars();
        navigation();
        Updater.initialize(this);
        if(retained==null&&Tunnel.active==null&&Tunnel.prefs(this).getBoolean("wanted",false)
                &&Tunnel.prefs(this).getBoolean("restore_ui",true)){
            // Do not ask for VPN permission just because the user opened Settings.
            try{if(VpnService.prepare(this)==null)start();}
            catch(RuntimeException denied){Tunnel.error=R.string.allow_vpn;}
        }
    }
    Page section(){
        switch(current){
            case DEVICE:return deviceParent;
            case HEALTH:return Page.HOME;
            case UPDATE:case LICENSES:return Page.SETTINGS;
            default:return current;
        }
    }
    private void navigation(){
        bar.removeAllViews();nav.removeAllViews();
        if(current==Page.HOME){
            ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.logo);
            logo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            bar.addView(logo,dp(33),dp(33));gap(bar,9);
        }else if(section()!=current){
            bar.addView(iconButton(R.drawable.ic_arrow_back,tr(R.string.back),v->back()));
        }
        TextView heading=text(tr(current==Page.HOME?R.string.masthead:current.title),current==Page.HOME?19:23,ink,true);
        if(Build.VERSION.SDK_INT>=28)heading.setAccessibilityHeading(true);
        flex(bar,heading);
        if(current==Page.SERVICES&&ServiceList.available(Tunnel.active))bar.addView(iconButton(R.drawable.ic_refresh,tr(R.string.refresh),v->services.refresh()));
        if(current==Page.HOME&&NetworkView.live()){
            TextView details=text(tr(R.string.network_details),14,accent,true);
            click(details,v->go(Page.HEALTH));details.setGravity(Gravity.CENTER);
            details.setMinHeight(dp(48));details.setPadding(dp(9),0,dp(9),0);bar.addView(details);
        }
        for(Page p:Page.values()){
            if(p.icon==0)continue;
            boolean active=p==section();
            LinearLayout tab=stack(false);tab.setGravity(Gravity.CENTER);
            click(tab,v->go(p));tab.setMinimumHeight(dp(58));tab.setSelected(active);
            tab.setContentDescription(tr(p.title));
            ImageView icon=glyph(p.icon,active?accent:muted);
            icon.setBackground(shape(active?tint:Color.TRANSPARENT,16,false));
            icon.setPadding(dp(14),dp(4),dp(14),dp(4));
            if(p==Page.SETTINGS){
                settingsTab=tab;
                FrameLayout slot=new FrameLayout(this);slot.addView(icon,dp(56),dp(32));
                updateDot=new View(this);updateDot.setBackground(shape(accent,5,false));
                updateDot.setVisibility(View.INVISIBLE);updateDot.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
                FrameLayout.LayoutParams dot=new FrameLayout.LayoutParams(dp(8),dp(8),Gravity.TOP|Gravity.END);
                dot.setMarginEnd(dp(6));dot.topMargin=dp(3);slot.addView(updateDot,dot);tab.addView(slot);
            }else tab.addView(icon,dp(56),dp(32));
            TextView name=text(tr(p.title),12,active?accent:muted,active);name.setGravity(Gravity.CENTER);
            name.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            put(tab,name,1);flex(nav,tab);
        }
        if(Build.VERSION.SDK_INT>=33)backMode();
    }
    @android.annotation.TargetApi(33) private void backMode(){
        if(current!=Page.HOME&&backCallback==null){
            android.window.OnBackInvokedCallback callback=this::back;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,callback);
            backCallback=callback;
        }else if(current==Page.HOME&&backCallback!=null){
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback((android.window.OnBackInvokedCallback)backCallback);
            backCallback=null;
        }
    }
    void offline(){
        empty(R.drawable.ic_hub,R.string.network_unavailable,R.string.connect_to_view);
        put(page,button(tr(R.string.network),false,v->go(Page.HOME)),12);
    }
    void closeKeyboard(){
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(page.getWindowToken(),0);
        page.clearFocus();
    }
    void go(Page next){
        closeKeyboard();
        if(next==current){scroll.smoothScrollTo(0,0);return;}
        positions[current.ordinal()]=scroll.getScrollY();
        if(current==Page.SERVICES)services.leave();
        if(current==Page.UPDATE)updates.leave();
        if(current==Page.DEVICE)devices.leaveDetail();
        if(next==Page.DEVICE){deviceParent=section();positions[next.ordinal()]=0;}
        current=next;
        navigation();
        render(true);
    }
    void back(){if(current!=Page.HOME)go(current==section()?Page.HOME:section());else super.onBackPressed();}
    @Override public void onBackPressed(){back();}
    void detail(NetworkView.Node node){
        if(node.id.isEmpty()){copy(node.address(),tr(R.string.private_ip));return;}
        selectedId=node.id;go(Page.DEVICE);
    }
    void rebuild(){
        positions[current.ordinal()]=scroll.getScrollY();previous=null;render(true);
    }
    void render(boolean replace){
        Tunnel t=Tunnel.active;
        if(t!=null)starting=false;
        else if(starting&&SystemClock.elapsedRealtime()>=startDeadline){
            starting=false;Tunnel.pending=null;
            if(shown)toast(tr(R.string.allow_vpn));
        }
        JSONObject state=NetworkView.current();
        boolean changed=previous!=state;
        if(changed){
            boolean sample=previous!=null;
            previous=state;network=new NetworkView(this,state);
            if(t==null||!NetworkView.live())traffic.clear();
            else if(sample||!traffic.measured)traffic.sample(t.uid,SystemClock.elapsedRealtime(),network);
        }
        boolean registered=Tunnel.prefs(this).getBoolean("registered",false);
        boolean recover=Tunnel.prefs(this).getBoolean("recover",false);
        String key=(t==null?"idle":t.uid)+":"+Tunnel.status+":"+Tunnel.error+":"+registered+":"+recover+
                ":"+Tunnel.match+":"+(t!=null&&t.managed())+":"+NetworkView.live()+":"+starting+":"+ServiceList.available(t);
        boolean transition=!last.equals(key);last=key;
        if(transition)navigation();
        if(shown&&SystemClock.elapsedRealtime()>=nextAutoCheck){
            Updater.checkIfDue(this);
            nextAutoCheck=SystemClock.elapsedRealtime()+(Updater.state().busy()?2500:60000);
        }
        updateIndicator();
        if(replace)page.removeAllViews();
        switch(current){
            case HOME:
                boolean homeChanged=changed&&home.changed();
                if(replace||transition||homeChanged){
                    if(!replace)positions[Page.HOME.ordinal()]=transition?0:scroll.getScrollY();
                    page.removeAllViews();home.show(t,registered,recover,starting);
                    restoreScroll();
                }
                home.rates();home.loginIfNeeded(t);break;
            case DEVICES:devices.show(replace||transition,changed);break;
            case DEVICE:devices.detail(replace||transition,changed);break;
            case HEALTH:if(replace||transition||changed)home.health();break;
            case SERVICES:services.show(replace||transition);break;
            case SETTINGS:settings.show(replace||transition);break;
            case UPDATE:updates.show(replace);break;
            case LICENSES:if(replace)settings.licenses();break;
        }
        if(replace&&current!=Page.HOME)restoreScroll();
    }
    private void restoreScroll(){
        Page p=current;int y=positions[p.ordinal()];
        scroll.post(()->{if(p==current)scroll.scrollTo(0,y);});
    }
    void scan(){
        if(checkSelfPermission(android.Manifest.permission.CAMERA)!=0)requestPermissions(new String[]{android.Manifest.permission.CAMERA},SCAN);
        else startActivityForResult(new Intent(this,Scan.class),SCAN);
    }
    void notificationSettings(){
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=0&&
                !options().getBoolean("notification_requested",false)){
            options().edit().putBoolean("notification_requested",true).apply();
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},NOTIFY);
        }else settings.notificationSettings();
    }
    @Override public void onRequestPermissionsResult(int id,String[] names,int[] result){
        super.onRequestPermissionsResult(id,names,result);
        if(id==SCAN){
            if(result.length>0&&result[0]==0)scan();
            else if(!isFinishing()&&!isDestroyed())new AlertDialog.Builder(this)
                    .setTitle(R.string.scan_code).setMessage(R.string.camera_help)
                    .setNegativeButton(R.string.paste_code,null)
                    .setPositiveButton(R.string.open_settings,(dialog,which)->{
                        try{startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.parse("package:"+getPackageName())));}
                        catch(ActivityNotFoundException denied){toast(tr(R.string.no_camera));}
                    }).show();
        }
        if(id==NOTIFY)rebuild();
    }
    boolean busy(){return asking||starting||Tunnel.active!=null;}
    void permit(Join candidate){
        if(busy())return;
        request=candidate;
        try{
            Intent intent=VpnService.prepare(this);
            if(intent!=null){asking=true;startActivityForResult(intent,VPN);}else start();
        }catch(RuntimeException e){asking=false;request=null;toast(tr(R.string.allow_vpn));}
    }
    private void start(){
        try{
            Tunnel.pending=request;request=null;starting=true;
            startDeadline=SystemClock.elapsedRealtime()+10000;
            startForegroundService(new Intent(this,Tunnel.class).setAction(Tunnel.START));
            draft="";
        }catch(Exception e){starting=false;Tunnel.pending=null;toast(tr(R.string.allow_vpn));}
    }
    @Override protected void onActivityResult(int id,int result,Intent intent){
        super.onActivityResult(id,result,intent);
        if(id==INSTALL_PERMISSION){updates.permissionResult();return;}
        if(id==VPN){asking=false;if(result==RESULT_OK)start();else{request=null;toast(tr(R.string.vpn_canceled));}}
        if(id==SCAN&&result==RESULT_OK&&intent!=null){
            String code=intent.getStringExtra("link");
            if(code!=null&&Join.LINK.matcher(code).matches()){draft=code;home.submit(code);}
            else toast(tr(R.string.invalid_qr));
        }
    }
    void askInstallPermission(Intent intent){startActivityForResult(intent,INSTALL_PERMISSION);}
    void systemVPN(){
        try{startActivity(new Intent(android.provider.Settings.ACTION_VPN_SETTINGS));}
        catch(ActivityNotFoundException ex){toast(tr(R.string.open_vpn));}
    }
    void browse(String url){
        if(url.isEmpty())return;
        try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE));}
        catch(ActivityNotFoundException e){toast(tr(R.string.no_browser));}
    }
    @Override protected void onResume(){
        super.onResume();shown=Tunnel.foreground=true;
        nextAutoCheck=0;
        if(current==Page.SETTINGS)rebuild();
        if(current==Page.SERVICES)services.resume();
        updates.resume();
        refresh.run();
    }
    @Override protected void onPause(){
        ui.removeCallbacks(refresh);shown=Tunnel.foreground=false;traffic.clear();previous=null;
        services.leave();super.onPause();
    }
    @Override protected void onDestroy(){
        ui.removeCallbacksAndMessages(null);
        devices.leaveDetail();services.leave();
        super.onDestroy();
    }
}
