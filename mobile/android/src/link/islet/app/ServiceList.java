package link.islet.app;

import android.app.AlertDialog;
import android.content.*;
import android.net.Uri;
import android.widget.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.*;

/** An on-demand, memory-only view. Recheck authorization even for copying. */
final class ServiceList {
    private static final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final Main app;
    private final Tunnel tunnel;
    private final LinearLayout rows;
    private final TextView note;
    private final AlertDialog dialog;
    private boolean busy;

    ServiceList(Main main,Tunnel current){
        app=main;tunnel=current;
        ScrollView scroll=new ScrollView(app);
        rows=app.stack(false);
        rows.setPadding(app.dp(22),0,app.dp(22),app.dp(16));
        scroll.addView(rows);
        note=app.text(app.getString(R.string.loading_access),14,app.muted,false);
        dialog=new AlertDialog.Builder(app).setTitle(app.getString(R.string.services)).setView(scroll)
            .setPositiveButton(app.getString(R.string.close),null).setNeutralButton(app.getString(R.string.refresh),null).show();
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v->load(null,false));
        load(null,false);
    }
    private boolean current(){
        return tunnel==Tunnel.active&&tunnel.tun&&!tunnel.ending&&Tunnel.foreground&&!app.isFinishing()&&!app.isDestroyed()&&dialog.isShowing();
    }
    private void load(JSONObject choice,boolean open){
        if(busy||!current())return;
        busy=true;
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setEnabled(false);
        if(choice==null){rows.removeAllViews();app.put(rows,note,12);}
        note.setText(choice==null?app.getString(R.string.loading_access):app.getString(R.string.verifying_service));
        worker.execute(()->{
            JSONArray entries=null;
            try{if(tunnel==Tunnel.active&&tunnel.tun&&!tunnel.ending)entries=Join.directory(tunnel);}
            catch(Exception ignored){}
            final JSONArray result=entries;
            app.runOnUiThread(()->{
                busy=false;
                if(!current()){dialog.dismiss();return;}
                dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setEnabled(true);
                rows.removeAllViews();
                app.put(rows,note,10);
                if(result==null){note.setText(app.getString(R.string.directory_failed));return;}
                note.setText(result.length()==0?app.getString(R.string.no_services):app.getString(R.string.allowed_services));
                JSONObject fresh=null;
                for(int i=0;i<result.length();i++){
                    JSONObject v=result.optJSONObject(i);
                    if(v==null)continue;
                    entry(v);
                    if(choice!=null&&v.optString("ID").equals(choice.optString("ID"))&&
                       v.optString("To").equals(choice.optString("To"))&&
                       v.optString("Proto").equals(choice.optString("Proto"))&&
                       v.optString("Address").equals(choice.optString("Address")))fresh=v;
                }
                if(choice==null)return;
                if(fresh==null){note.setText(app.getString(R.string.service_changed));return;}
                String address=fresh.optString("Address");
                if(!open){app.copy(address,app.getString(R.string.service_address));return;}
                if(!fresh.optBoolean("Online")||!"https".equals(fresh.optString("Proto"))||!address.startsWith("https://")){
                    note.setText(app.getString(R.string.cannot_open));return;
                }
                try{
                    // The system browser validates the certificate using its own trust store.
                    app.startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(address)).addCategory(Intent.CATEGORY_BROWSABLE));
                }catch(ActivityNotFoundException e){app.toast(app.getString(R.string.no_browser));}
            });
        });
    }
    private void entry(JSONObject v){
        boolean online=v.optBoolean("Online");
        String proto=v.optString("Proto");
        app.put(rows,app.text(online?v.optString("Label"):app.getString(R.string.service_offline,v.optString("Label")),17,app.ink,true),20);
        app.put(rows,app.text(proto.toUpperCase(java.util.Locale.US)+"  ·  "+v.optString("Address"),13,app.muted,false),5);
        LinearLayout actions=app.stack(true);
        if(online&&proto.equals("https")){
            app.flex(actions,app.button(app.getString(R.string.open),true,x->load(v,true)));
            actions.addView(new android.view.View(app),app.dp(10),1);
        }
        app.flex(actions,app.button(app.getString(R.string.copy_address),false,x->load(v,false)));
        app.put(rows,actions,10);
    }
}
