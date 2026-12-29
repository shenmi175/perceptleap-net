package link.islet.app;

import android.app.AlertDialog;
import android.content.*;
import android.net.*;
import android.os.Build;
import android.text.*;
import android.view.*;
import android.widget.*;
import java.util.*;

final class HomePage {
    private final Main a;
    private String signature;
    private TextView receive,send;
    HomePage(Main activity){a=activity;}

    boolean changed(){
        NetworkView data=a.network;
        StringBuilder key=new StringBuilder().append(data.dns).append('/').append(data.online)
                .append('/').append(data.peers.size());
        if(data.self!=null)key.append('/').append(data.self.address()).append('/').append(data.self.dns);
        for(NetworkView.Node n:data.peers)if(n.pinned)
            key.append('/').append(n.id).append('/').append(n.name).append('/').append(n.address()).append(n.online);
        String next=key.toString();
        if(next.equals(signature))return false;
        signature=next;return true;
    }
    private void heading(int title){
        TextView h=a.text(a.tr(title),26,a.ink,true);
        if(Build.VERSION.SDK_INT>=28)h.setAccessibilityHeading(true);
        a.put(a.page,h,12);
    }
    void show(Tunnel tunnel,boolean registered,boolean recovery,boolean starting){
        receive=send=null;
        if(tunnel==null&&!registered&&!recovery&&!starting)joinForm();
        else connection(tunnel,registered,recovery,starting);
        if(Tunnel.error!=0){
            TextView msg=a.text(a.tr(Tunnel.error),15,a.danger,false);
            msg.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            a.put(a.page,msg,14);
        }
    }
    private void joinForm(){
        heading(R.string.join);
        a.note(a.page,a.tr(R.string.join_help),6);
        LinearLayout c=a.card(a.page,20,16);
        a.put(c,a.button(a.tr(R.string.scan_code),true,R.drawable.ic_qr_code_scanner,v->a.scan()),0);
        a.put(c,a.text(a.tr(R.string.code_label),14,a.ink,true),20);
        EditText field=a.field(R.string.code_hint,true);
        field.setText(a.draft);field.setSelection(field.length());
        a.put(c,field,8);
        Button action=a.button(a.tr(R.string.next),false,v->submit(field.getText().toString()));
        a.put(c,action,12);
        updateAction(action,a.draft.trim());
        field.setOnEditorActionListener((v,id,e)->{if(action.isEnabled())action.performClick();return true;});
        field.addTextChangedListener(new AppUi.Watch(){
            public void afterTextChanged(Editable s){
                a.draft=s.toString();
                String value=a.draft.trim();
                updateAction(action,value);
                if(complete(value)){
                    // Only new user input may start pairing, never a restored draft.
                    field.post(()->{
                        if(a.shown&&field.isAttachedToWindow()&&a.current==Main.Page.HOME&&
                                field.getText().toString().trim().equals(value)&&!a.busy())submit(value);
                    });
                }
            }
        });
    }
    private boolean complete(String value){
        return Join.GROUP.matcher(value).matches()||Join.LINK.matcher(value).matches();
    }
    private boolean pairing(String value){return complete(value)||value.contains("/")&&!value.startsWith("https://");}
    private void updateAction(Button action,String value){
        action.setText(value.isEmpty()?R.string.next:pairing(value)?R.string.request_pair:R.string.continue_login);
        a.enable(action,!value.isEmpty());
    }
    void submit(String entry){
        if(a.busy()||a.current!=Main.Page.HOME)return;
        String value=entry.trim();
        boolean pair=pairing(value);
        try{
            Join candidate=new Join(value,"",pair);
            String host=Tunnel.host(a);
            if(!host.isEmpty()&&!candidate.host.equals(host)){a.toast(a.tr(R.string.site_bound));return;}
            a.closeKeyboard();
            if(pair){a.permit(candidate);return;}
            new AlertDialog.Builder(a).setTitle(R.string.confirm_server).setMessage(a.tr(R.string.confirm_domain,candidate.origin))
                    .setPositiveButton(R.string.next,(d,w)->a.permit(candidate)).setNegativeButton(R.string.cancel,null).show();
        }catch(IllegalArgumentException ex){a.toast(a.tr(pair?R.string.full_code:R.string.enter_domain));}
    }
    void loginIfNeeded(Tunnel t){
        if(t!=null&&!t.ending&&!t.opened&&a.shown&&!Tunnel.browser.isEmpty()){
            t.opened=true;a.browse(Tunnel.browser);
        }
    }
    private void connection(Tunnel t,boolean registered,boolean recovery,boolean starting){
        boolean live=NetworkView.live();
        boolean managed=t!=null&&t.managed();
        LinearLayout c=a.card(a.page,6,18);
        LinearLayout row=a.stack(true);
        row.addView(a.glyph(R.drawable.ic_shield,live?a.accent:a.muted),a.dp(27),a.dp(27));
        a.gap(row,9);
        int status=t!=null?Tunnel.status:starting?R.string.connecting:R.string.disconnected;
        TextView label=a.text(a.tr(status),22,live?a.accent:a.ink,true);
        label.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        a.flex(row,label);a.put(c,row,0);
        String host=Tunnel.host(a);
        if(!host.isEmpty())a.note(c,host,6);
        if(live){
            LinearLayout rates=a.stack(true);
            receive=a.text("",14,a.ink,true);send=a.text("",14,a.ink,true);
            a.flex(rates,receive);a.gap(rates,6);a.flex(rates,send);
            a.put(c,rates,14);rates();
        }
        if(t!=null&&!Tunnel.match.isEmpty()){
            a.note(c,a.tr(R.string.match_hint),14);
            TextView code=a.text(Tunnel.match,30,a.accent,true);code.setLetterSpacing(0.12f);
            code.setTextIsSelectable(false);a.put(c,code,2);
        }
        if(t!=null&&!Tunnel.browser.isEmpty())a.put(c,a.button(a.tr(R.string.open_login),true,v->{
            if(t==Tunnel.active&&!t.ending&&t.valid(Tunnel.browser))a.browse(Tunnel.browser);
        }),16);
        int action=managed?R.string.manage_vpn:t==null?(recovery?R.string.recover:R.string.connect):
                registered&&!recovery?R.string.disconnect:R.string.cancel_join;
        Button control=a.button(a.tr(action),t==null,v->{
            if(t!=Tunnel.active)return;
            if(t==null)a.permit(null);else if(t.managed())a.systemVPN();else t.finish(0);
        });
        a.enable(control,!starting&&(t==null||!t.ending));a.put(c,control,16);
        if(t==null&&recovery){
            a.note(c,a.tr(R.string.recovery_detail),12);
            a.put(c,a.button(a.tr(R.string.stop_recovery),false,v->new AlertDialog.Builder(a)
                    .setMessage(R.string.stop_recovery_detail).setNegativeButton(R.string.back,null)
                    .setPositiveButton(R.string.stop_recovery,(d,w)->{
                        if(!a.busy()){Tunnel.abandon(a);a.rebuild();}
                    }).show()),10);
        }
        if(live){
            NetworkView.Node me=a.network.self;
            if(me!=null&&!me.address().isEmpty()){
                LinearLayout own=a.group();
                a.value(own,R.string.private_ip,me.address());
                if(!me.dns.isEmpty()&&a.network.dns)a.value(own,R.string.private_dns_name,me.dns);
            }
            LinearLayout info=a.group();
            a.item(info,R.drawable.ic_devices,R.string.devices,a.tr(R.string.peer_summary,a.network.online,a.network.peers.size()),
                    v->a.go(Main.Page.DEVICES));
            a.item(info,R.drawable.ic_apps,R.string.services,ServiceList.available(t)?a.tr(R.string.allowed_services):a.tr(R.string.catalog_limited),
                    v->a.go(Main.Page.SERVICES));
            LinearLayout favorites=null;
            for(NetworkView.Node n:a.network.peers)if(n.pinned){
                if(favorites==null){a.section(R.string.favorites);favorites=a.group();}
                DevicesPage.row(a,favorites,n);
                if(favorites.getChildCount()>=5)break;
            }
        }else if(t==null&&registered&&!recovery&&!starting){
            a.note(a.page,a.tr(R.string.disconnected_hint),14);
        }
    }
    private String size(long bytes){
        return android.text.format.Formatter.formatShortFileSize(a,bytes);
    }
    void rates(){
        if(receive==null||send==null)return;
        String rx=a.traffic.rxRate<0?a.tr(R.string.no_rate):a.tr(R.string.rate,size(a.traffic.rxRate));
        String tx=a.traffic.txRate<0?a.tr(R.string.no_rate):a.tr(R.string.rate,size(a.traffic.txRate));
        String incoming=a.tr(R.string.receiving,rx),outgoing=a.tr(R.string.sending,tx);
        if(!receive.getText().toString().equals(incoming))receive.setText(incoming);
        if(!send.getText().toString().equals(outgoing))send.setText(outgoing);
    }
    private void transport(LinearLayout parent){
        Tunnel t=Tunnel.active;
        Engine e=t==null?null:t.engine;
        if(e==null||e.physical==null)return;
        NetworkCapabilities caps=e.cm.getNetworkCapabilities(e.physical);
        if(caps==null)return;
        if(caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI))
            a.item(parent,R.drawable.ic_wifi,R.string.uplink,a.tr(R.string.wifi),null);
        else if(caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR))
            a.item(parent,R.drawable.ic_signal_cellular_alt,R.string.uplink,a.tr(R.string.cellular),null);
        else if(caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
            a.item(parent,R.drawable.ic_link,R.string.uplink,a.tr(R.string.ethernet),null);
    }
    void health(){
        a.page.removeAllViews();
        NetworkView n=a.network;
        if(!NetworkView.live()||n.self==null){a.offline();return;}
        LinearLayout info=a.group();
        transport(info);
        a.item(info,R.drawable.ic_shield,R.string.vpn_tunnel,a.tr(Tunnel.status),null);
        a.item(info,R.drawable.ic_dns,R.string.control_service,a.tr(n.self.online?R.string.online:R.string.syncing),null);
        a.item(info,R.drawable.ic_link,R.string.private_dns,n.dns?n.suffix:a.tr(R.string.dns_unavailable),null);
        a.item(info,R.drawable.ic_devices,R.string.devices,a.tr(R.string.peer_summary,n.online,n.peers.size()),v->a.go(Main.Page.DEVICES));
        if(a.traffic.measured)a.item(info,R.drawable.ic_download,R.string.peer_totals,
                a.tr(R.string.peer_traffic,size(a.traffic.rx),size(a.traffic.tx)),null);
        a.section(R.string.this_device);
        LinearLayout own=a.group();
        a.value(own,R.string.device_name,n.self.title());
        a.value(own,R.string.ipv4,n.self.ip);
        a.value(own,R.string.ipv6,n.self.ipv6);
        a.value(own,R.string.private_dns_name,n.self.dns);
        a.note(a.page,a.tr(R.string.network_scope),12);
    }
}
