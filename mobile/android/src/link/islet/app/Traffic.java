package link.islet.app;

import java.util.HashMap;
import java.util.Map;

/** Only compare the same peers in successive foreground samples from the same VPN. */
final class Traffic {
    private String session="";
    private long time;
    private Map<String,long[]> previous=new HashMap<>();
    long rx,tx;
    long rxRate=-1,txRate=-1;
    boolean measured;

    void clear(){
        previous=new HashMap<>();time=rx=tx=0;rxRate=txRate=-1;session="";measured=false;
    }
    void sample(String id,long now,NetworkView network){
        Map<String,long[]> counters=new HashMap<>();
        for(NetworkView.Node n:network.peers)
            if(!n.id.isEmpty()&&n.rx>=0&&n.tx>=0)counters.put(n.id,new long[]{n.rx,n.tx});
        update(id,now,counters);
    }
    void update(String id,long now,Map<String,long[]> counters){
        if(!id.equals(session)||now-time>12000||now<=time)clear();
        long bytesIn=0,bytesOut=0;
        boolean matched=false;
        rx=tx=0;measured=!counters.isEmpty();
        for(Map.Entry<String,long[]> row:counters.entrySet()){
            long[] current=row.getValue(),old=previous.get(row.getKey());
            rx+=current[0];tx+=current[1];
            if(old==null||current[0]<old[0]||current[1]<old[1])continue;
            bytesIn+=current[0]-old[0];bytesOut+=current[1]-old[1];matched=true;
        }
        rxRate=matched?Math.round(bytesIn*1000d/(now-time)):-1;
        txRate=matched?Math.round(bytesOut*1000d/(now-time)):-1;
        previous=counters;session=id;time=now;
    }
}
