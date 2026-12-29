package link.islet.app;

import android.content.*;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.os.Handler;
import android.os.Looper;
import java.io.*;
import java.util.concurrent.*;
import static link.islet.app.UpdateTransfer.*;

/** One process-wide operation. It holds the application context, never a window. */
final class Updater {
    enum Step { IDLE, CHECKING, CURRENT, AVAILABLE, DOWNLOADING, PAUSED, VERIFYING, READY, ERROR }
    static final class State {
        final Step step;
        final AndroidRelease release;
        final int bytes;
        final Issue issue;
        State(Step step,AndroidRelease release,int bytes,Issue issue){
            this.step=step;this.release=release;this.bytes=bytes;this.issue=issue;
        }
        boolean busy(){return step==Step.CHECKING||step==Step.DOWNLOADING||step==Step.VERIFYING;}
        boolean offered(){return release!=null&&step!=Step.CURRENT;}
    }
    private static final ExecutorService executor=Executors.newSingleThreadExecutor();
    private static volatile State state=new State(Step.IDLE,null,0,null);
    private static volatile UpdateTransfer current;
    private static boolean initialized;
    private static final long DAY=86400000L;
    private static final String CACHE="envelope";
    static State state(){return state;}
    static String version(Context context){
        try{return context.getPackageManager().getPackageInfo(context.getPackageName(),0).versionName;}
        catch(PackageManager.NameNotFoundException e){return "";}
    }
    static boolean newer(String current,String next)throws IOException{return AndroidRelease.newer(current,next);}
    static SharedPreferences prefs(Context c){return c.getSharedPreferences("application-updates",0);}
    private static File part(Context c){return new File(c.getCacheDir(),"upgrade.part.apk");}
    static long checked(Context c){return prefs(c).getLong("checked",0);}
    static boolean automatic(Context c){return prefs(c).getBoolean("auto",false);}
    static boolean due(long now,long checked,long attempted){
        return (now<checked||now-checked>=DAY)&&(now<attempted||now-attempted>=3600000L);
    }
    static void checkIfDue(Context c){
        State before=state;
        if(!automatic(c)||before.busy()||(before.offered()&&before.step!=Step.AVAILABLE))return;
        long now=System.currentTimeMillis();
        if(!due(now,checked(c),prefs(c).getLong("attempted",0)))return;
        ConnectivityManager network=c.getSystemService(ConnectivityManager.class);
        if(network!=null&&network.getActiveNetwork()!=null&&!network.isActiveNetworkMetered()){
            synchronized(Updater.class){
                if(state==before)check(c);
            }
        }
    }
    private static void clear(Context app){
        part(app).delete();UpdateFile.apk(app).delete();
    }
    private static int retained(Context app,AndroidRelease release){
        File temp=part(app);
        long bytes=temp.length();
        if(bytes>release.size||!release.sha256.equals(prefs(app).getString("transfer",""))){
            temp.delete();return 0;
        }
        return (int)bytes;
    }
    static synchronized void initialize(Context c){
        if(initialized)return;
        initialized=true;
        Context app=c.getApplicationContext();
        String raw=prefs(app).getString(CACHE,"");
        if(raw.isEmpty()){
            executor.execute(()->clear(app));return;
        }
        state=new State(Step.VERIFYING,null,0,null);
        executor.execute(()->inspect(app,raw,null));
    }
    static synchronized void check(Context c){
        if(state.busy())return;
        Context app=c.getApplicationContext();
        State previous=state;
        state=new State(Step.CHECKING,null,0,null);
        prefs(app).edit().putLong("attempted",System.currentTimeMillis()).apply();
        executor.execute(()->inspect(app,null,previous));
    }
    private static void inspect(Context app,String saved,State previous){
        try{
            String raw=saved==null?new UpdateTransfer().manifest():saved;
            AndroidRelease release=AndroidRelease.verifyManifest(app,raw);
            SharedPreferences.Editor edit=prefs(app).edit();
            if(saved==null)edit.putLong("checked",System.currentTimeMillis());
            if(!newer(version(app),release.version)){
                clear(app);
                edit.remove("transfer").putString(CACHE,raw).apply();
                state=new State(Step.CURRENT,release,0,null);return;
            }
            int bytes=retained(app,release);
            File verified=UpdateFile.apk(app);
            boolean ready=false;
            if(verified.exists()){
                try{release.verifyPackage(app,verified);ready=true;}
                catch(Failure invalid){verified.delete();}
            }
            edit.putString(CACHE,raw).putString("transfer",release.sha256).apply();
            state=new State(ready?Step.READY:bytes>0?Step.PAUSED:Step.AVAILABLE,release,ready?release.size:bytes,null);
        }catch(Exception e){
            if(saved!=null){prefs(app).edit().remove(CACHE).remove("transfer").apply();clear(app);}
            Issue failure=issue(e);
            if(previous!=null&&previous.offered()&&
                    (failure==Issue.NETWORK||failure==Issue.TIMEOUT||failure==Issue.RATE)){
                // A failed refresh does not discard a verified offer or a resumable download.
                state=new State(previous.step,previous.release,previous.bytes,failure);
            }else state=new State(Step.ERROR,null,0,failure);
        }
    }
    static synchronized void download(Context c){
        if(state.busy()||!state.offered()||state.step==Step.READY)return;
        Context app=c.getApplicationContext();
        AndroidRelease release=state.release;
        UpdateTransfer transfer=new UpdateTransfer();
        current=transfer;
        state=new State(Step.DOWNLOADING,release,state.bytes,null);
        executor.execute(()->{
            File temp=part(app);
            try{
                transfer.download(release.asset(),temp,release.size,
                        count->state=new State(Step.DOWNLOADING,release,count,null));
                if(transfer.paused())throw new InterruptedIOException();
                state=new State(Step.VERIFYING,release,release.size,null);
                release.verifyPackage(app,temp);
                if(!temp.renameTo(UpdateFile.apk(app)))throw new Failure(Issue.STORAGE);
                state=new State(Step.READY,release,release.size,null);
            }catch(Exception e){
                Issue problem=issue(e);
                if(problem==Issue.DIGEST||problem==Issue.PACKAGE||problem==Issue.SOURCE||problem==Issue.TRUST)temp.delete();
                int bytes=retained(app,release);
                state=transfer.paused()?new State(Step.PAUSED,release,bytes,null):new State(Step.ERROR,release,bytes,problem);
            }finally{if(current==transfer)current=null;}
        });
    }
    static void pause(){
        UpdateTransfer transfer=current;
        if(transfer!=null&&state.step==Step.DOWNLOADING)transfer.pause();
    }
    /** Recheck the signed manifest, installed signer and cached file after the settings round trip. */
    static synchronized void prepareInstall(Context context,Runnable onReady){
        if(state.step!=Step.READY||state.release==null)return;
        Context app=context.getApplicationContext();
        final AndroidRelease expected=state.release;
        state=new State(Step.VERIFYING,expected,expected.size,null);
        executor.execute(()->{
            File file=UpdateFile.apk(app);
            try{
                AndroidRelease release=AndroidRelease.verifyManifest(app,prefs(app).getString(CACHE,""));
                if(!release.sha256.equals(expected.sha256)||!release.version.equals(expected.version))throw new Failure(Issue.TRUST);
                release.verifyPackage(app,file);
                State ready=new State(Step.READY,release,release.size,null);
                state=ready;
                new Handler(Looper.getMainLooper()).post(()->{if(state==ready)onReady.run();});
            }catch(Exception e){
                file.delete();
                state=new State(Step.ERROR,expected,0,issue(e));
            }
        });
    }
}
