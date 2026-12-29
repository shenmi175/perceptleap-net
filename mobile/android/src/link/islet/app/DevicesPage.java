package link.islet.app;

import android.net.Uri;
import android.text.Editable;
import android.text.format.Formatter;
import android.view.*;
import android.widget.*;
import org.json.JSONObject;
import java.time.*;
import java.time.format.*;
import java.util.*;
import java.util.concurrent.*;

final class DevicesPage {
    private static final ExecutorService probes=Executors.newSingleThreadExecutor();
    private final Main a;
    private LinearLayout results;
    private TextView summary,probeNote,traffic;
    private final TextView[] filters=new TextView[3];
    private String detailKey="",listKey="",probeTarget="";
    private int probeGeneration;
    private boolean testing;
    private int result;
    private long latency;

    DevicesPage(Main activity){a=activity;}
    void show(boolean replace,boolean changed){
        if(!NetworkView.live()){
            if(replace||changed){a.page.removeAllViews();a.offline();}
            return;
        }
        if(replace||results==null){
            a.page.removeAllViews();
            EditText search=a.field(R.string.search_devices,false);
            search.setText(a.query);search.setSelection(search.length());
            search.setOnEditorActionListener((v,id,e)->{a.closeKeyboard();return true;});
            search.addTextChangedListener(new AppUi.Watch(){
                public void afterTextChanged(Editable value){a.query=value.toString();populate();}
            });
            a.put(a.page,search,3);
            LinearLayout row=a.stack(true);row.setBackground(a.shape(a.color("#E4EBED","#252E31"),13,false));
            row.setPadding(a.dp(3),a.dp(3),a.dp(3),a.dp(3));
            int[] labels={R.string.all_devices,R.string.online,R.string.favorites};
            for(int i=0;i<labels.length;i++){
                final int index=i;
                TextView tab=a.text(a.tr(labels[i]),14,a.muted,true);
                tab.setGravity(Gravity.CENTER);tab.setMinHeight(a.dp(48));
                tab.setFocusable(true);
                tab.setOnClickListener(v->{a.filter=index;populate();});
                a.flex(row,tab);filters[i]=tab;
            }
            a.put(a.page,row,12);
            summary=a.note(a.page,"",14);
            results=a.stack(false);a.put(a.page,results,0);
            listKey="";
        }
        if(replace||changed)populate();
    }
    private void populate(){
        for(int i=0;i<filters.length;i++){
            boolean active=a.filter==i;
            TextView tab=filters[i];
            tab.setSelected(active);
            tab.setTextColor(active?a.accent:a.muted);
            tab.setBackground(active?a.shape(a.panel,11,false):null);
        }
        List<NetworkView.Node> matches=new ArrayList<>();
        StringBuilder key=new StringBuilder().append(a.network.peers.size()).append(':').append(a.filter);
        for(NetworkView.Node n:a.network.peers){
            if(a.filter==1&&!n.online||a.filter==2&&!n.pinned||!n.matches(a.query))continue;
            matches.add(n);
            key.append('|').append(n.id).append('|').append(n.title()).append('|').append(n.address())
                    .append('|').append(n.os).append(n.online).append(n.pinned);
        }
        key.append(a.query.isEmpty());
        if(listKey.equals(key.toString()))return;
        listKey=key.toString();
        summary.setText(a.tr(R.string.results_count,matches.size(),a.network.peers.size()));
        results.removeAllViews();
        if(matches.isEmpty()){
            int message=a.network.peers.isEmpty()?R.string.no_devices:
                    (a.filter==2&&a.query.isEmpty()?R.string.no_pins:R.string.no_matches);
            a.note(results,a.tr(message),18).setGravity(Gravity.CENTER);
            return;
        }
        LinearLayout rows=a.card(results,8,4);
        for(NetworkView.Node node:matches)row(a,rows,node);
        a.note(results,a.tr(R.string.device_hint),12);
    }
    static void row(Main a,LinearLayout parent,NetworkView.Node n){
        a.divider(parent,54);
        LinearLayout row=a.stack(true);
        LinearLayout content=a.stack(true);a.flex(row,content);
        a.click(content,v->a.detail(n));
        content.setPadding(a.dp(10),a.dp(13),0,a.dp(13));
        ImageView icon=a.glyph(n.icon(),n.online?a.accent:a.muted);
        icon.setBackground(a.shape(n.online?a.tint:a.bg,11,false));
        icon.setPadding(a.dp(7),a.dp(7),a.dp(7),a.dp(7));
        content.addView(icon,a.dp(36),a.dp(36));a.gap(content,10);
        LinearLayout name=a.stack(false);a.flex(content,name);
        LinearLayout first=a.stack(true);
        TextView title=a.text(n.title(),16,a.ink,true);
        title.setMaxLines(2);title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        a.flex(first,title);
        if(n.pinned){
            ImageView star=a.glyph(R.drawable.ic_star,a.accent);
            star.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
            star.setContentDescription(a.tr(R.string.pinned));first.addView(star,a.dp(18),a.dp(18));
        }
        a.put(name,first,0);
        String status=a.tr(n.online?R.string.online:R.string.offline);
        a.put(name,a.text(status+" · "+n.address(),13,n.online?a.accent:a.muted,false),4);
        row.addView(a.iconButton(R.drawable.ic_content_copy,a.tr(R.string.copy_address_accessible,n.title(),n.address(),status),
                v->{
                    if(n.id.isEmpty()?NetworkView.live():fresh(a,n)!=null)a.copy(n.address(),a.tr(R.string.private_ip));
                    else a.toast(a.tr(R.string.network_changed));
                }));
        a.put(parent,row,0);
    }
    void leaveDetail(){probeGeneration++;testing=false;result=0;detailKey=probeTarget="";probeNote=null;traffic=null;}
    void detail(boolean replace,boolean changed){
        if(!replace&&!changed)return;
        NetworkView.Node n=a.network.find(a.selectedId);
        if(n==null){
            leaveDetail();a.page.removeAllViews();
            if(NetworkView.live())a.empty(R.drawable.ic_devices,R.string.device_missing,R.string.device_changed);
            else a.offline();
            return;
        }
        String key=Arrays.asList(n.id,n.host,n.dns,n.address(),n.ipv6,n.os,n.online?"":n.seen,
                String.valueOf(n.online),String.valueOf(n.pinned),String.valueOf(a.network.https(n))).toString();
        if(!replace&&detailKey.equals(key)){traffic(n);return;}
        Tunnel owner=Tunnel.active;
        String target=(owner==null?"":owner.uid)+"|"+n.id+"|"+n.address()+"|"+n.dns+"|"+n.online;
        if(!probeTarget.isEmpty()&&!probeTarget.equals(target))leaveDetail();
        detailKey=key;probeTarget=target;
        a.page.removeAllViews();
        LinearLayout head=a.card();
        LinearLayout row=a.stack(true);
        a.flex(row,a.text(n.title(),20,a.ink,true));
        row.addView(a.iconButton(n.pinned?R.drawable.ic_star:R.drawable.ic_star_outline,
                a.tr(n.pinned?R.string.unpin:R.string.pin),v->{
                    if(fresh(a,n)!=null){n.togglePin(a);a.rebuild();}else a.toast(a.tr(R.string.network_changed));
                }));
        a.put(head,row,0);
        String state=a.tr(n.online?R.string.online:R.string.offline);
        String os=n.os;
        switch(os.toLowerCase(Locale.ROOT)){
            case "windows":os="Windows";break;
            case "linux":os="Linux";break;
            case "darwin":case "macos":os="macOS";break;
            case "ios":os="iOS";break;
            case "android":os="Android";break;
        }
        a.put(head,a.text(os.isEmpty()?state:state+" · "+os,14,n.online?a.accent:a.muted,true),0);
        if(!n.online)lastSeen(head,n.seen);
        LinearLayout addresses=a.group();
        a.value(addresses,R.string.ipv4,n.ip);
        a.value(addresses,R.string.ipv6,n.ipv6);
        a.value(addresses,R.string.private_dns_name,n.dns);
        if(!n.host.isEmpty()&&!n.host.equals(n.title()))a.value(addresses,R.string.device_name,n.host);
        a.section(R.string.connectivity);
        LinearLayout health=a.card();
        probeNote=a.text("",15,a.ink,true);
        probeNote.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);a.put(health,probeNote,0);
        Button test=a.button(a.tr(R.string.test_device),true,v->probe(n));
        a.enable(test,!testing);a.put(health,test,12);
        if(a.network.https(n)&&n.online){
            a.put(health,a.button(a.tr(R.string.test_https),false,v->{
                NetworkView.Node actual=fresh(a,n);
                if(actual!=null&&actual.online&&a.network.https(actual))a.browse("https://"+actual.dns+"/");
                else a.toast(a.tr(R.string.network_changed));
            }),8);
        }
        updateProbe();
        a.note(health,a.tr(R.string.probe_scope),10);
        traffic=a.note(a.page,"",14);traffic(n);
    }
    private void traffic(NetworkView.Node node){
        if(traffic==null)return;
        boolean valid=node.rx>=0&&node.tx>=0;
        traffic.setVisibility(valid?View.VISIBLE:View.GONE);
        if(valid)traffic.setText(a.tr(R.string.peer_traffic,Formatter.formatShortFileSize(a,node.rx),Formatter.formatShortFileSize(a,node.tx)));
    }
    private void lastSeen(LinearLayout parent,String value){
        try{
            Instant instant=Instant.parse(value);
            if(instant.isBefore(Instant.EPOCH))return;
            String date=DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM,FormatStyle.SHORT)
                    .withLocale(a.getResources().getConfiguration().getLocales().get(0))
                    .format(instant.atZone(ZoneId.systemDefault()));
            a.note(parent,a.tr(R.string.last_seen,date),6);
        }catch(DateTimeException ignored){}
    }
    private static NetworkView.Node fresh(Main a,NetworkView.Node expected){
        NetworkView.Node v=new NetworkView(a,NetworkView.current()).find(expected.id);
        return v!=null&&v.address().equals(expected.address())&&v.dns.equals(expected.dns)?v:null;
    }
    private void updateProbe(){
        if(probeNote==null)return;
        if(testing)probeNote.setText(R.string.checking_route);
        else if(result==0)probeNote.setText(R.string.probe_prompt);
        else if(result==R.string.probe_failed||result==R.string.network_changed)probeNote.setText(result);
        else probeNote.setText(a.tr(R.string.probe_ok,a.tr(result),latency));
    }
    private void probe(NetworkView.Node node){
        Tunnel t=Tunnel.active;
        if(testing)return;
        if(t==null||t.engine==null||fresh(a,node)==null){result=R.string.network_changed;updateProbe();return;}
        testing=true;int generation=++probeGeneration;
        detail(true,false);
        probes.execute(()->{
            int route;long ms=0;
            try{
                if(t!=Tunnel.active||!t.tun||t.ending)throw new IllegalStateException();
                JSONObject reply=t.engine.call("POST","ping?type=disco&ip="+Uri.encode(node.address()),null);
                double seconds=reply.getDouble("LatencySeconds");
                if(!reply.optString("Err").isEmpty()||!Double.isFinite(seconds)||seconds<0)throw new IllegalStateException();
                ms=Math.round(seconds*1000);
                route=reply.optInt("DERPRegionID")>0||!reply.optString("PeerRelay").isEmpty()?R.string.relay:
                        reply.optString("Endpoint").isEmpty()?R.string.unknown_path:R.string.direct;
            }catch(Exception ex){route=R.string.probe_failed;}
            final int code=route;final long value=ms;
            a.runOnUiThread(()->{
                if(generation!=probeGeneration||a.isDestroyed()||a.current!=Main.Page.DEVICE)return;
                testing=false;latency=value;
                result=t==Tunnel.active&&fresh(a,node)!=null?code:R.string.network_changed;
                detail(true,false);
            });
        });
    }
}
