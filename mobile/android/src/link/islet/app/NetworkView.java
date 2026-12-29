package link.islet.app;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;

/** Immutable view of the current engine snapshot. No netmap is written to disk. */
final class NetworkView {
    static final class Node {
        final String id,name,host,dns,ip,ipv6,os,seen;
        final boolean online,pinned;
        final long rx,tx;
        Node(JSONObject value,SharedPreferences pins,String scope){
            ip=address(value,false);ipv6=address(value,true);
            dns=value.optString("DNSName","").replaceFirst("[.]$","");
            host=value.optString("HostName","");
            name=dns.isEmpty()?host:dns.split("\\.",2)[0];
            id=value.optString("ID","");
            os=value.optString("OS","");
            online=value.optBoolean("Online");
            seen=value.optString("LastSeen","");
            rx=value.optLong("RxBytes",-1);tx=value.optLong("TxBytes",-1);
            pinned=!id.isEmpty()&&pins.getBoolean(pin(scope,id),false);
        }
        static String address(JSONObject value,boolean ipv6){
            JSONArray list=value.optJSONArray("TailscaleIPs");
            if(list!=null)for(int i=0;i<list.length();i++){
                String valueAt=list.optString(i,"");
                if(!valueAt.isEmpty()&&valueAt.contains(":")==ipv6)return valueAt;
            }
            return "";
        }
        String address(){return ip.isEmpty()?ipv6:ip;}
        String title(){return name.isEmpty()?address():name;}
        boolean matches(String q){
            return q.isEmpty()||(name+"\n"+host+"\n"+dns+"\n"+ip+"\n"+ipv6+"\n"+os)
                    .toLowerCase(Locale.ROOT).contains(q.trim().toLowerCase(Locale.ROOT));
        }
        int icon(){
            switch(os.toLowerCase(Locale.ROOT)){
                case "android":case "ios":return R.drawable.ic_smartphone;
                case "linux":return R.drawable.ic_storage;
                default:return R.drawable.ic_laptop;
            }
        }
        private static String pin(String site,String id){
            try{
                byte[] digest=MessageDigest.getInstance("SHA-256").digest((site+"\n"+id).getBytes(StandardCharsets.UTF_8));
                return Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
            }catch(java.security.NoSuchAlgorithmException impossible){throw new AssertionError(impossible);}
        }
        void togglePin(Context c){
            if(id.isEmpty())return;
            SharedPreferences.Editor edit=c.getSharedPreferences("favorites",0).edit();
            String key=pin(Tunnel.host(c),id);
            if(pinned)edit.remove(key);else edit.putBoolean(key,true);
            edit.apply();
        }
    }
    final Node self;
    final List<Node> peers;
    final int online;
    final boolean dns;
    final String suffix,account;
    NetworkView(Context c,JSONObject status){
        SharedPreferences pins=c.getSharedPreferences("favorites",0);
        String site=Tunnel.host(c);
        JSONObject owner=status.optJSONObject("Self"),tail=status.optJSONObject("CurrentTailnet");
        self=owner==null?null:new Node(owner,pins,site);
        JSONObject users=status.optJSONObject("User");
        JSONObject profile=users==null||owner==null?null:users.optJSONObject(owner.optString("UserID"));
        account=profile==null?"":profile.optString("LoginName",profile.optString("DisplayName",""));
        dns=Tunnel.dns(c)&&tail!=null&&tail.optBoolean("MagicDNSEnabled");
        suffix=tail==null?"":tail.optString("MagicDNSSuffix","").replaceFirst("[.]$","");
        ArrayList<Node> rows=new ArrayList<>();
        int count=0;
        JSONObject map=status.optJSONObject("Peer");
        if(map!=null)for(Iterator<String> i=map.keys();i.hasNext();){
            JSONObject v=map.optJSONObject(i.next());
            if(v==null||!v.optBoolean("InNetworkMap",true))continue;
            Node n=new Node(v,pins,site);
            if(n.address().isEmpty())continue;
            rows.add(n);
            if(n.online)count++;
        }
        rows.sort(Comparator.comparing((Node n)->!n.pinned).thenComparing(n->!n.online)
                .thenComparing(Node::title,String.CASE_INSENSITIVE_ORDER).thenComparing(n->n.address()));
        peers=Collections.unmodifiableList(rows);
        online=count;
    }
    Node find(String id){
        if(id==null||id.isEmpty())return null;
        for(Node node:peers)if(id.equals(node.id))return node;
        return null;
    }
    boolean https(Node node){
        return dns&&!suffix.isEmpty()&&Join.HOST.matcher(node.dns).matches()&&node.dns.endsWith("."+suffix);
    }
    static boolean live(){
        Tunnel t=Tunnel.active;
        return t!=null&&t.tun&&!t.ending&&"Running".equals(Tunnel.state.optString("BackendState"));
    }
    static JSONObject current(){
        return live()?Tunnel.state:EMPTY;
    }
    private static final JSONObject EMPTY=new JSONObject();
}
