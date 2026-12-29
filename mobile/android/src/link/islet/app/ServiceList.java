package link.islet.app;

import android.os.SystemClock;
import android.view.*;
import android.widget.*;
import java.util.concurrent.*;
import org.json.*;

/** Authorization is refreshed before every action. A paused screen cannot launch a browser. */
final class ServiceList {
    private static final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final Main a;
    private Tunnel owner;
    private TextView note;
    private LinearLayout rows;
    private int generation;
    private boolean busy,loaded;
    private long refreshAfter;
    private String lastMode="";
    ServiceList(Main main){a=main;}
    static boolean available(Tunnel t){
        JSONObject self=Tunnel.state.optJSONObject("Self");
        return t!=null&&t==Tunnel.active&&NetworkView.live()&&t.engine!=null&&self!=null&&
                self.optBoolean("Online")&&t.engine.store.contains("directory-reader");
    }
    void resume(){lastMode="";}
    void leave(){
        generation++;busy=false;loaded=false;lastMode="";owner=null;refreshAfter=0;
        if(rows!=null)rows.removeAllViews();
        rows=null;note=null;
    }
    void show(boolean replace){
        Tunnel t=Tunnel.active;
        String mode=!NetworkView.live()?"offline":!available(t)?"missing":t.uid;
        if(!replace&&lastMode.equals(mode)){
            if(!busy&&rows!=null&&SystemClock.elapsedRealtime()>=refreshAfter)load(null,false);
            return;
        }
        leave();lastMode=mode;a.page.removeAllViews();
        if(!NetworkView.live()){a.offline();return;}
        if(!available(t)){
            boolean reading=t!=null&&t.engine!=null&&t.engine.store.contains("directory-reader");
            a.empty(R.drawable.ic_apps,reading?R.string.directory_failed:R.string.catalog_limited,
                    reading?R.string.network_changed:R.string.no_directory_key);
            a.put(a.page,a.button(a.tr(R.string.devices),false,v->a.go(Main.Page.DEVICES)),12);
            return;
        }
        owner=t;
        build();
        load(null,false);
    }
    private void build(){
        note=a.note(a.page,a.tr(R.string.loading_access),6);
        note.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        rows=a.stack(false);a.put(a.page,rows,2);
    }
    void refresh(){if(!busy)show(true);}
    private void load(JSONObject choice,boolean open){
        Tunnel t=owner;
        if(busy||!available(t)||!a.shown||a.current!=Main.Page.SERVICES)return;
        int token=++generation;busy=true;
        if(choice==null&&!loaded)note.setText(R.string.loading_access);
        if(choice!=null)note.setText(R.string.verifying_service);
        worker.execute(()->{
            JSONArray items=null;
            try{if(available(t))items=Join.directory(t);}catch(Exception ignored){}
            final JSONArray entries=items;
            a.runOnUiThread(()->{
                if(token!=generation||a.isFinishing()||a.isDestroyed()||!a.shown||a.current!=Main.Page.SERVICES)return;
                busy=false;
                if(!available(t)){show(true);return;}
                refreshAfter=SystemClock.elapsedRealtime()+60000;
                JSONObject fresh=present(entries,choice);
                if(choice==null)return;
                if(fresh==null){note.setText(R.string.service_changed);return;}
                String address=fresh.optString("Address");
                if(!open){a.copy(address,a.tr(R.string.service_address));return;}
                if(!canOpen(fresh)){note.setText(R.string.cannot_open);return;}
                a.browse(address);
            });
        });
    }
    /** Render only the entries returned by the engine's filtered service projection. */
    JSONObject present(JSONArray entries,JSONObject choice){
        if(rows==null)build();
        loaded=entries!=null;
        rows.removeAllViews();
        if(entries==null){
            note.setText(R.string.directory_failed);
            a.put(rows,a.button(a.tr(R.string.retry),false,v->refresh()),16);return null;
        }
        note.setText(entries.length()==0?R.string.no_services:R.string.allowed_services);
        if(!Tunnel.dns(a))note.setText(note.getText()+"\n"+a.tr(R.string.dns_services_off));
        JSONObject fresh=null;
        for(int i=0;i<entries.length();i++){
            JSONObject entry=entries.optJSONObject(i);
            if(entry==null)continue;
            item(entry);
            if(choice!=null&&sameTarget(choice,entry))fresh=entry;
        }
        return fresh;
    }
    static boolean sameTarget(JSONObject a,JSONObject b){
        for(String k:new String[]{"ID","To","Proto","Address"})
            if(a.optString(k).isEmpty()||!a.optString(k).equals(b.optString(k)))return false;
        return true;
    }
    private boolean canOpen(JSONObject entry){
        return Tunnel.dns(a)&&entry.optBoolean("Online")&&"https".equals(entry.optString("Proto"))&&
                entry.optString("Address").startsWith("https://");
    }
    private void item(JSONObject entry){
        boolean online=entry.optBoolean("Online");
        LinearLayout c=a.card(rows,12,16),line=a.stack(true);
        line.addView(a.glyph(R.drawable.ic_apps,online?a.accent:a.muted),a.dp(22),a.dp(22));a.gap(line,8);
        a.flex(line,a.text(entry.optString("Label"),17,a.ink,true));
        a.gap(line,6);
        line.addView(a.text(a.tr(online?R.string.online:R.string.offline),13,online?a.accent:a.muted,false));
        a.put(c,line,0);
        NetworkView.Node host=a.network.find(entry.optString("To"));
        String protocol=entry.optString("Proto").toUpperCase(java.util.Locale.ROOT);
        a.note(c,host==null?protocol:protocol+" · "+host.title(),8);
        a.put(c,a.text(entry.optString("Address"),14,a.ink,false),6);
        LinearLayout actions=a.stack(true);
        if(canOpen(entry)){
            a.flex(actions,a.button(a.tr(R.string.open),true,v->load(entry,true)));a.gap(actions,10);
        }
        a.flex(actions,a.button(a.tr(R.string.copy_address),false,v->load(entry,false)));
        a.put(c,actions,14);
    }
}
