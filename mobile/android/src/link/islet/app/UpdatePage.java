package link.islet.app;

import android.content.*;
import android.net.Uri;
import android.provider.Settings;
import android.view.View;
import android.widget.*;
import java.time.*;
import java.time.format.*;
import static link.islet.app.Updater.*;

/** Only an explicit tap on this page can pass a verified APK to the system installer. */
final class UpdatePage {
    private final Main a;
    private State previous;
    private TextView amount;
    private ProgressBar progress;
    private int note;
    private boolean permissionReturned;
    private int visit;
    void leave(){visit++;permissionReturned=false;note=0;}

    UpdatePage(Main activity){a=activity;}
    static String summary(Main a,State s){
        switch(s.step){
            case CURRENT:return a.tr(R.string.up_to_date);
            case CHECKING:return a.tr(R.string.checking_update);
            case DOWNLOADING:return a.tr(R.string.downloading);
            case VERIFYING:return a.tr(R.string.verifying);
            case READY:return a.tr(R.string.ready);
            case ERROR:return a.tr(R.string.retry);
            case PAUSED:return a.tr(R.string.paused);
            case AVAILABLE:return a.tr(R.string.new_version,s.release.version);
            default:return a.tr(R.string.update_check);
        }
    }
    private int problem(UpdateTransfer.Issue issue){
        switch(issue){
            case NETWORK:return R.string.update_network;
            case TIMEOUT:return R.string.update_timeout;
            case TRUST:return R.string.update_untrusted;
            case PACKAGE:return R.string.update_package;
            case DIGEST:return R.string.update_digest;
            case SPACE:return R.string.update_space;
            case STORAGE:return R.string.update_storage;
            case RATE:return R.string.update_rate;
            case UNAVAILABLE:return R.string.update_missing;
            default:return R.string.update_source;
        }
    }
    void show(boolean replace){
        State s=state();
        if(!replace&&s==previous)return;
        if(!replace&&previous!=null&&s.step==Step.DOWNLOADING&&previous.step==Step.DOWNLOADING){
            previous=s;meter(s);return;
        }
        previous=s;
        a.page.removeAllViews();amount=null;progress=null;
        LinearLayout top=a.card(a.page,4,18);
        LinearLayout row=a.stack(true);
        ImageView logo=new ImageView(a);logo.setImageResource(R.drawable.logo);
        logo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        row.addView(logo,a.dp(50),a.dp(50));a.gap(row,12);
        LinearLayout names=a.stack(false);a.flex(row,names);
        a.put(names,a.text(a.tr(R.string.masthead),19,a.ink,true),0);
        a.note(names,a.tr(R.string.running_version,version(a)),2);a.put(top,row,0);
        String title=s.step==Step.IDLE?a.tr(R.string.update_prompt):s.step==Step.ERROR?a.tr(R.string.update_error):summary(a,s);
        TextView status=a.text(title,17,s.issue==null?a.ink:a.danger,true);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        a.put(top,status,19);
        if(s.issue!=null)a.note(top,a.tr(problem(s.issue)),6);
        if(s.step!=Step.READY)note=0;
        if(note!=0)a.note(top,a.tr(note),6);
        if(s.offered())a.note(top,a.tr(R.string.release_info,s.release.version,megabytes(s.release.size)),6);
        else if(checked(a)>0){
            String date=DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM,FormatStyle.SHORT)
                    .withLocale(a.getResources().getConfiguration().getLocales().get(0))
                    .format(Instant.ofEpochMilli(checked(a)).atZone(ZoneId.systemDefault()));
            a.note(top,a.tr(R.string.last_checked,date),6);
        }
        if(s.step==Step.CHECKING||s.step==Step.VERIFYING||s.step==Step.DOWNLOADING||s.step==Step.PAUSED||s.bytes>0&&s.step==Step.ERROR){
            progress=new ProgressBar(a,null,android.R.attr.progressBarStyleHorizontal);
            boolean showBytes=s.release!=null&&s.step!=Step.VERIFYING;
            progress.setIndeterminate(!showBytes);a.put(top,progress,14);
            if(showBytes){amount=a.note(top,"",3);meter(s);}
        }
        if(s.step==Step.DOWNLOADING)action(top,R.string.pause,false,v->pause());
        else if(s.step==Step.READY){
            a.note(top,a.tr(R.string.install_help),10);
            action(top,R.string.install,true,v->install());
        }else if(!s.busy()&&s.offered()){
            int label=s.bytes>0?R.string.resume_download:s.step==Step.ERROR?R.string.retry_download:R.string.download;
            action(top,label,true,v->{download(a);show(true);});
        }
        if(!s.busy()){
            boolean retry=s.step==Step.ERROR&&!s.offered();
            action(top,retry?R.string.retry:R.string.update_check,!s.offered(),v->{check(a);show(true);});
        }
        LinearLayout options=a.group();
        a.toggle(options,R.drawable.ic_history,R.string.auto_updates,a.tr(R.string.auto_help),automatic(a),(button,enabled)->{
            prefs(a).edit().putBoolean("auto",enabled).apply();
            if(enabled)checkIfDue(a);
        });
        a.item(options,R.drawable.ic_open_in_new,R.string.release_notes,a.tr(R.string.github),v->{
            AndroidRelease release=state().release;
            a.browse(UpdateTransfer.ROOT+(release==null?"latest":"tag/v"+release.version));
        });
        a.note(a.page,a.tr(R.string.update_privacy),14);
    }
    private String megabytes(int count){
        return String.format(a.getResources().getConfiguration().getLocales().get(0),"%.1f",count/1048576.0);
    }
    private void meter(State s){
        if(amount==null||progress==null||s.release==null)return;
        progress.setMax(s.release.size);progress.setProgress(s.bytes);
        amount.setText(a.tr(R.string.download_amount,megabytes(s.bytes),megabytes(s.release.size),
                (int)((long)s.bytes*100/s.release.size)+"%"));
    }
    private void action(LinearLayout parent,int label,boolean primary,View.OnClickListener tap){
        a.put(parent,a.button(a.tr(label),primary,tap),12);
    }
    private void install(){
        if(a.current!=Main.Page.UPDATE||!a.shown||state().step!=Step.READY)return;
        note=0;
        try{
            if(!a.getPackageManager().canRequestPackageInstalls()){
                a.askInstallPermission(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+a.getPackageName())));
                return;
            }
            int startedOn=visit;
            prepareInstall(a,()->{
                if(visit!=startedOn||!a.shown||a.isFinishing()||a.isDestroyed()||a.current!=Main.Page.UPDATE)return;
                try{
                    a.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(UpdateFile.URI,"application/vnd.android.package-archive")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                }catch(RuntimeException blocked){note=R.string.install_denied;show(true);}
            });
            show(true);
        }catch(RuntimeException e){note=R.string.install_denied;show(true);}
    }
    void permissionResult(){permissionReturned=true;if(a.shown)resume();}
    void resume(){
        if(!permissionReturned)return;
        permissionReturned=false;
        if(a.current!=Main.Page.UPDATE||state().step!=Step.READY)return;
        try{
            if(a.getPackageManager().canRequestPackageInstalls())install();
            else{note=R.string.install_canceled;show(true);}
        }catch(RuntimeException denied){note=R.string.install_denied;show(true);}
    }
}
