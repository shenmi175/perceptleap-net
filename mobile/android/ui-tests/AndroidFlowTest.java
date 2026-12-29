package link.islet.app;
import org.junit.Test;
import org.junit.After;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.*;
import static org.robolectric.Shadows.shadowOf;
import static org.junit.Assert.*;
import android.app.*;
import android.os.*;
import android.view.*;
import android.widget.*;
import android.graphics.*;
import android.content.res.*;
import org.json.*;
import java.io.*;
import java.lang.reflect.Field;
@RunWith(RobolectricTestRunner.class)
@Config(sdk={26,36}, qualifiers="zh-rCN-w393dp-h852dp-port-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class AndroidFlowTest {
    void snap(Main a,String name)throws Exception {
        shadowOf(Looper.getMainLooper()).idle();
        View view=a.getWindow().getDecorView();
        Configuration cfg=a.getResources().getConfiguration();
        int w=a.dp(cfg.screenWidthDp),h=a.dp(cfg.screenHeightDp);
        for(int i=0;i<2;i++){
            view.measure(View.MeasureSpec.makeMeasureSpec(w,View.MeasureSpec.EXACTLY),View.MeasureSpec.makeMeasureSpec(h,View.MeasureSpec.EXACTLY));
            view.layout(0,0,w,h);
            shadowOf(Looper.getMainLooper()).idle();
        }
        // Save visual references for the current SDK, run interaction assertions on both.
        if(RuntimeEnvironment.getApiLevel()!=36)return;
        Bitmap bitmap=Bitmap.createBitmap(w,h,Bitmap.Config.ARGB_8888);
        view.draw(new Canvas(bitmap));
        File folder=new File(System.getProperty("islet.screens","shots"));
        folder.mkdirs();
        try(FileOutputStream f=new FileOutputStream(new File(folder,name+".png"))){bitmap.compress(Bitmap.CompressFormat.PNG,100,f);}
        bitmap.recycle();
        System.out.println("rendered "+name);
    }
    static TextView find(View x,String s){
        if(x instanceof TextView&&s.equals(((TextView)x).getText().toString()))return (TextView)x;
        if(x instanceof ViewGroup){
            ViewGroup v=(ViewGroup)x;
            for(int i=0;i<v.getChildCount();i++){TextView child=find(v.getChildAt(i),s);if(child!=null)return child;}
        }
        return null;
    }
    static void tap(Main a,int id){
        View n=find(a.getWindow().getDecorView(),a.tr(id));
        assertNotNull(a.tr(id),n);
        while(n!=null&&!n.isClickable())n=(View)n.getParent();
        assertNotNull(n);assertTrue(n.performClick());
    }
    static JSONObject node(String id,String name,String os,int ip,boolean online)throws Exception{
        return new JSONObject().put("ID",id).put("HostName",name).put("DNSName",name+".mesh.example.org.").put("Online",online)
                .put("OS",os).put("TailscaleIPs",new JSONArray().put("100.64.0."+ip).put("fd7a:115c:a1e0::"+ip))
                .put("RxBytes",145382).put("TxBytes",48140);
    }
    static void fake(Main a)throws Exception{
        Tunnel t=Robolectric.buildService(Tunnel.class).create().get();
        t.tun=true;Tunnel.active=t;Tunnel.status=R.string.connected;
        Tunnel.prefs(a).edit().putBoolean("registered",true).putString("host","net.example.org").apply();
        Tunnel.state=new JSONObject().put("BackendState","Running")
            .put("CurrentTailnet",new JSONObject().put("MagicDNSEnabled",true).put("MagicDNSSuffix","mesh.example.org"))
            .put("Self",node("1","pixel-9","android",1,true))
            .put("Peer",new JSONObject().put("a",node("2","studio","windows",2,true))
            .put("b",node("3","cloud","linux",3,true))
            .put("c",node("4","office","macOS",4,false)));
        a.rebuild();
    }
    @After public void clear()throws Exception{
        state(new Updater.State(Updater.Step.IDLE,null,0,null));
        Tunnel.active=null;Tunnel.match="";Tunnel.status=R.string.disconnected;Tunnel.state=new JSONObject();
    }

    private static void state(Updater.State next)throws Exception{
        Field field=Updater.class.getDeclaredField("state");
        field.setAccessible(true);field.set(null,next);
    }
    private static View description(View view,String title){
        if(title.contentEquals(view.getContentDescription()==null?"":view.getContentDescription()))return view;
        if(view instanceof ViewGroup){
            ViewGroup group=(ViewGroup)view;
            for(int i=0;i<group.getChildCount();i++){
                View result=description(group.getChildAt(i),title);
                if(result!=null)return result;
            }
        }
        return null;
    }
    private static EditText field(View v){
        if(v instanceof EditText)return (EditText)v;
        if(v instanceof ViewGroup){
            ViewGroup group=(ViewGroup)v;
            for(int i=0;i<group.getChildCount();i++){
                EditText result=field(group.getChildAt(i));if(result!=null)return result;
            }
        }
        return null;
    }
    @Test public void navigationAndLiveViews()throws Exception{
        try(var controller=Robolectric.buildActivity(Main.class).setup()){
            Main a=controller.get();
            snap(a,"04-new-join");
            assertFalse(Updater.automatic(a));
            field(a.page).setText("incomplete");
            tap(a,R.string.settings);snap(a,"05-settings");
            tap(a,R.string.software_update);snap(a,"06-update");
            assertEquals(Main.Page.UPDATE,a.current);
            assertNotNull(find(a.page,a.tr(R.string.update_check)));
            assertEquals(0,Updater.checked(a));
            a.back();assertEquals(Main.Page.SETTINGS,a.current);
            a.back();assertEquals(Main.Page.HOME,a.current);
            assertEquals("incomplete",field(a.page).getText().toString());
            fake(a);
            snap(a,"07-network");
            tap(a,R.string.network_details);assertEquals(Main.Page.HEALTH,a.current);
            snap(a,"11-health");
            a.back();tap(a,R.string.devices);
            snap(a,"08-devices");
            EditText search=field(a.page);
            search.setText("100.64.0.3");
            assertNotNull(find(a.page,"cloud"));
            assertNull(find(a.page,"studio"));
            search.setText("sTuDiO.mesh");
            assertNull(find(a.page,"cloud"));
            assertNotNull(find(a.page,"studio"));
            search.setText("");
            tap(a,R.string.online);
            assertNull(find(a.page,"office"));
            tap(a,R.string.services_tab);
            snap(a,"09-no-services");
            assertNotNull(find(a.page,a.tr(R.string.no_directory_key)));
            a.go(Main.Page.DEVICES);
            a.detail(a.network.find("2"));
            snap(a,"10-details");
            assertTrue(description(a.page,a.tr(R.string.pin)).performClick());
            assertTrue(a.network.find("2").pinned);
            a.back();tap(a,R.string.favorites);
            assertNotNull(find(a.page,"studio"));
            assertNull(find(a.page,"cloud"));
            a.go(Main.Page.HOME);
            assertNotNull(find(a.page,"studio"));
            a.detail(a.network.find("2"));
            assertNotNull(find(a.page,"100.64.0.2"));
            JSONObject changed=new JSONObject(Tunnel.state.toString());
            changed.getJSONObject("Peer").remove("a");Tunnel.state=changed;
            a.render(false);
            assertNull(find(a.page,"100.64.0.2"));
            assertNotNull(find(a.page,a.tr(R.string.device_changed)));
            a.back();assertEquals(Main.Page.HOME,a.current);
            Tunnel.state=new JSONObject();Tunnel.match="123456";Tunnel.status=R.string.awaiting_approval;
            a.render(false);
            assertNotNull(find(a.page,"123456"));Tunnel.match="";
            Tunnel.active=null;Tunnel.status=R.string.disconnected;
            a.go(Main.Page.DEVICES);
            assertNotNull(find(a.page,a.tr(R.string.network_unavailable)));
            assertNull(find(a.page,"studio"));
        }
    }
    @Test @Config(qualifiers="en-rUS-w320dp-h640dp-port-night-xhdpi")
    public void narrowUpdateAndAppearance()throws Exception{
        try(var controller=Robolectric.buildActivity(Main.class).setup()){
            Main a=controller.get();
            assertTrue(a.night);
            assertEquals("Settings",a.tr(R.string.settings));
            snap(a,"12-narrow");
            tap(a,R.string.settings);snap(a,"13-settings-night");
            tap(a,R.string.software_update);
            AndroidRelease release=new AndroidRelease("0.38.0",26000000,"a".repeat(64));
            state(new Updater.State(Updater.Step.AVAILABLE,release,0,null));
            a.render(false);
            assertNotNull(description(a.getWindow().getDecorView(),a.tr(R.string.settings_update)));
            state(new Updater.State(Updater.Step.DOWNLOADING,release,18200000,null));
            a.render(false);
            assertNotNull(find(a.page,a.tr(R.string.pause)));
            snap(a,"14-update-progress");
            state(new Updater.State(Updater.Step.PAUSED,release,18200000,null));a.render(false);
            assertNotNull(find(a.page,a.tr(R.string.resume_download)));
            state(new Updater.State(Updater.Step.READY,release,26000000,null));a.render(false);
            assertNotNull(find(a.page,a.tr(R.string.install)));
            assertNull(shadowOf(a).getNextStartedActivity());
            snap(a,"15-ready");
            state(new Updater.State(Updater.Step.ERROR,null,0,UpdateTransfer.Issue.TRUST));a.render(false);
            assertNotNull(find(a.page,a.tr(R.string.update_untrusted)));
            assertNull(find(a.page,a.tr(R.string.install)));
            a.go(Main.Page.HOME);fake(a);
            snap(a,"16-network-night");a.go(Main.Page.DEVICES);snap(a,"17-list-night");
        }
    }
    @Test public void preferencesAndDirectory()throws Exception{
        try(var controller=Robolectric.buildActivity(Main.class).setup()){
            Main a=controller.get();
            a.go(Main.Page.SETTINGS);
            Switch restore=(Switch)find(a.page,a.tr(R.string.restore_app));
            assertTrue(restore.isChecked());
            restore.performClick();
            a.go(Main.Page.HOME);a.go(Main.Page.SETTINGS);
            assertFalse(((Switch)find(a.page,a.tr(R.string.restore_app))).isChecked());
            assertFalse(Tunnel.prefs(a).getBoolean("restore_ui",true));
            a.go(Main.Page.UPDATE);
            assertFalse(((Switch)find(a.page,a.tr(R.string.auto_updates))).isChecked());
            assertNull(shadowOf(a).getNextStartedActivity());
            a.go(Main.Page.HOME);fake(a);
            a.go(Main.Page.SERVICES);
            // The fixture contains only entries the engine projected for this phone.
            a.page.removeAllViews();
            ServiceList list=new ServiceList(a);
            JSONObject web=new JSONObject().put("ID","a").put("To","3").put("Label","Photos")
                    .put("Proto","https").put("Online",true).put("Address","https://cloud.mesh.example.org/");
            JSONObject tcp=new JSONObject().put("ID","b").put("To","2").put("Label","SSH")
                    .put("Proto","tcp").put("Online",true).put("Address","100.64.0.2:22");
            JSONArray data=new JSONArray().put(web).put(tcp);
            assertSame(web,list.present(data,web));
            assertNotNull(find(a.page,a.tr(R.string.open)));
            snap(a,"18-services");
            // Loss of access, DNS changes and failures must remove stale actions.
            assertNull(list.present(new JSONArray().put(tcp),web));
            assertNull(find(a.page,a.tr(R.string.open)));
            assertNull(find(a.page,"Photos"));
            Tunnel.prefs(a).edit().putBoolean("dns",false).apply();
            list.present(data,null);
            assertNull(find(a.page,a.tr(R.string.open)));
            list.present(null,null);
            assertNull(find(a.page,"SSH"));
            assertNotNull(find(a.page,a.tr(R.string.retry)));
            list.leave();
            assertNull(shadowOf(a).getNextStartedActivity());
        }
    }
    @Test public void apkSelectionAndServiceIdentity()throws Exception{
        JSONObject asset=new JSONObject().put("size",100).put("sha256","f".repeat(64));
        JSONObject assets=new JSONObject().put("IsletLink-Android-0.37.0-arm64.apk",asset);
        JSONObject release=new JSONObject().put("name","perceptleap-net").put("version","0.37.0").put("assets",assets);
        AndroidRelease chosen=AndroidRelease.parseTrusted(release);
        assertEquals("download/v0.37.0/IsletLink-Android-0.37.0-arm64.apk",chosen.asset());
        for(Object size:new Object[]{0,-1,4294967396L,0.5,"10",UpdateTransfer.MAX_APK+1}){
            asset.put("size",size);
            try{AndroidRelease.parseTrusted(release);fail("invalid size");}
            catch(UpdateTransfer.Failure e){assertEquals(UpdateTransfer.Issue.TRUST,e.issue);}
        }
        release.put("version","0.38.0");
        try{AndroidRelease.parseTrusted(release);fail("missing APK");}
        catch(UpdateTransfer.Failure e){assertEquals(UpdateTransfer.Issue.UNAVAILABLE,e.issue);}
        JSONObject choice=new JSONObject().put("ID","demo").put("To","host").put("Proto","tcp").put("Address","100.64.0.1:80");
        assertTrue(ServiceList.sameTarget(choice,new JSONObject(choice.toString())));
        for(String key:new String[]{"ID","To","Proto","Address"}){
            assertFalse(ServiceList.sameTarget(choice,new JSONObject(choice.toString()).put(key,"changed")));
        }
    }
}
