package link.islet.app;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.*;
import java.time.*;
import java.time.format.*;
import java.util.*;

/** Account and device actions stay separate from ordinary preferences. */
final class SettingsPage {
    private final Main a;
    private String previous="";
    SettingsPage(Main activity){a=activity;}

    void show(boolean replace){
        Updater.State update=Updater.state();
        String host=Tunnel.host(a);
        boolean joined=Tunnel.prefs(a).getBoolean("registered",false);
        boolean pending=Tunnel.prefs(a).getBoolean("recover",false);
        boolean dns=Tunnel.dns(a);
        String key=host+"|"+joined+pending+dns+Tunnel.dnsBusy+update.step+expiry()+a.network.account;
        if(!replace&&previous.equals(key))return;
        previous=key;a.page.removeAllViews();
        LinearLayout first=a.group();
        String version=a.tr(R.string.running_version,Updater.version(a));
        a.item(first,R.drawable.ic_system_update,R.string.software_update,
                version+" · "+UpdatePage.summary(a,update),v->a.go(Main.Page.UPDATE));
        a.item(first,R.drawable.ic_language,R.string.language,AppLanguage.choices(a)[AppLanguage.index(a)],v->AppLanguage.choose(a));
        a.item(first,R.drawable.ic_dark_mode,R.string.theme,themeOptions()[theme()],v->chooseTheme());

        a.section(R.string.network_preferences);
        LinearLayout network=a.group();
        Switch resolver=a.toggle(network,R.drawable.ic_dns,R.string.private_dns,
                a.tr(Tunnel.dnsBusy?R.string.applying:dns?R.string.dns_on_help:R.string.dns_off_help),dns,
                (button,value)->{
                    button.setEnabled(false);
                    Tunnel.setDns(a,value,ok->{
                        if(a.isFinishing()||a.isDestroyed()||!a.shown)return;
                        if(!ok)a.toast(a.tr(R.string.dns_change_failed));
                        if(a.current==Main.Page.SETTINGS)a.rebuild();
                    });
                });
        resolver.setEnabled(!Tunnel.dnsBusy&&(Tunnel.active==null||NetworkView.live()));
        a.toggle(network,R.drawable.ic_history,R.string.restore_app,a.tr(R.string.restore_app_help),
                Tunnel.prefs(a).getBoolean("restore_ui",true),(button,enabled)->
                        Tunnel.prefs(a).edit().putBoolean("restore_ui",enabled).apply());
        if(Build.VERSION.SDK_INT>=29){
            a.item(network,R.drawable.ic_shield,R.string.always_on,
                    a.tr(Tunnel.active!=null&&Tunnel.active.managed()?R.string.managed_now:R.string.manage_in_system),
                    v->new AlertDialog.Builder(a).setTitle(R.string.restore_title).setMessage(R.string.restore_body)
                            .setPositiveButton(R.string.open_settings,(d,w)->a.systemVPN()).setNegativeButton(R.string.cancel,null).show());
        }else a.item(network,R.drawable.ic_shield,R.string.system_vpn,"",v->a.systemVPN());
        NotificationManager manager=a.getSystemService(NotificationManager.class);
        NotificationChannel channel=manager.getNotificationChannel("network");
        boolean notifications=manager.areNotificationsEnabled()&&(channel==null||channel.getImportance()!=NotificationManager.IMPORTANCE_NONE);
        a.item(network,R.drawable.ic_notifications_none,R.string.vpn_notifications,
                a.tr(notifications?R.string.enabled:R.string.notifications_off),v->a.notificationSettings());

        a.section(R.string.identity);
        LinearLayout account=a.group();
        if(host.isEmpty())a.item(account,R.drawable.ic_hub,R.string.join,a.tr(R.string.not_joined),v->a.go(Main.Page.HOME));
        else{
            a.value(account,R.string.control_service,host);
            if(!a.network.account.isEmpty())a.value(account,R.string.network_account,a.network.account);
            if(joined&&!pending){
                a.item(account,R.drawable.ic_vpn_key,R.string.device_expiry,expiry(),null);
                if(!a.busy()){
                    a.item(account,R.drawable.ic_verified_user,R.string.renew,"",v->{
                        if(a.busy()||!Tunnel.host(a).equals(host))return;
                        a.go(Main.Page.HOME);a.permit(new Join(host,"",false));
                    });
                }else a.item(account,R.drawable.ic_verified_user,R.string.renew,a.tr(R.string.renew_disconnect),null);
            }
            if(!a.busy()&&!pending){
                LinearLayout reset=a.item(account,R.drawable.ic_logout,R.string.reset,a.tr(R.string.reset_hint),v->confirmReset());
                reset.setContentDescription(a.tr(R.string.reset)+". "+a.tr(R.string.reset_hint));
            }
        }
        a.section(R.string.about);
        LinearLayout about=a.group();
        a.item(about,R.drawable.ic_description,R.string.licenses,"",v->a.go(Main.Page.LICENSES));
        a.note(a.page,a.tr(R.string.network_scope),12);
    }
    private String expiry(){
        try{
            Instant at=Instant.parse(Tunnel.prefs(a).getString("expiry",""));
            if(at.isBefore(Instant.EPOCH))return a.tr(R.string.expiry_unknown);
            long ms=at.toEpochMilli()-System.currentTimeMillis();
            if(ms<=0)return a.tr(R.string.expired);
            int days=Math.toIntExact(1+(ms-1)/86400000);
            String date=DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)
                    .withLocale(a.getResources().getConfiguration().getLocales().get(0))
                    .format(at.atZone(ZoneId.systemDefault()).toLocalDate());
            return a.getResources().getQuantityString(R.plurals.days_remaining,days,days,date);
        }catch(Exception e){return a.tr(R.string.expiry_unknown);}
    }
    private int theme(){
        int index=a.options().getInt("theme",0);
        return index>=0&&index<=2?index:0;
    }
    private String[] themeOptions(){return new String[]{a.tr(R.string.language_system),a.tr(R.string.light),a.tr(R.string.dark)};}
    private void chooseTheme(){
        new AlertDialog.Builder(a).setTitle(R.string.theme)
                .setSingleChoiceItems(themeOptions(),theme(),(dialog,index)->{
                    dialog.dismiss();if(theme()==index)return;
                    a.options().edit().putInt("theme",index).apply();a.recreate();
                }).setNegativeButton(R.string.cancel,null).show();
    }
    void notificationSettings(){
        try{
            NotificationManager nm=a.getSystemService(NotificationManager.class);
            boolean useChannel=nm.areNotificationsEnabled()&&nm.getNotificationChannel("network")!=null;
            Intent intent=new Intent(useChannel?Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS:Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            if(useChannel)intent.putExtra(Settings.EXTRA_CHANNEL_ID,"network");
            a.startActivity(intent.putExtra(Settings.EXTRA_APP_PACKAGE,a.getPackageName()));
        }catch(ActivityNotFoundException e){
            try{a.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+a.getPackageName())));}
            catch(ActivityNotFoundException ignored){a.toast(a.tr(R.string.open_settings));}
        }
    }
    private void confirmReset(){
        new AlertDialog.Builder(a).setTitle(R.string.reset_title).setMessage(R.string.reset_detail)
                .setNegativeButton(R.string.cancel,null).setPositiveButton(R.string.reset_confirm,(x,y)->{
                    if(!a.busy()&&!Tunnel.prefs(a).getBoolean("recover",false))
                        a.getSystemService(ActivityManager.class).clearApplicationUserData();
                }).show();
    }
    void licenses(){
        TextView t=a.text(a.tr(R.string.loading),13,a.ink,false);a.put(a.page,t,6);
        new Thread(()->{
            String body;
            try(Scanner in=new Scanner(a.getAssets().open("NOTICE.txt"),"UTF-8")){body=in.useDelimiter("\\A").next();}
            catch(Exception e){body=a.tr(R.string.license_error);}
            final String text=body;
            a.runOnUiThread(()->{
                if(!a.isDestroyed()&&a.current==Main.Page.LICENSES&&t.isAttachedToWindow())t.setText(text);
            });
        },"islet-notices").start();
    }
}
