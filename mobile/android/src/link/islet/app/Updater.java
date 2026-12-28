package link.islet.app;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.provider.Settings;
import java.io.*;
import java.net.URL;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;
import libtailscale.Libtailscale;

final class Updater {
    private static final String ROOT="https://github.com/shenmi175/perceptleap-net/releases/";
    private static final ExecutorService queue=Executors.newSingleThreadExecutor();
    private static HttpsURLConnection open(String path)throws Exception{
        URL url=new URL(ROOT+path);
        for(int i=0;i<5;i++){
            if(!"https".equals(url.getProtocol())||url.getUserInfo()!=null||url.getPort()!=-1||
                !Arrays.asList("github.com","release-assets.githubusercontent.com","objects.githubusercontent.com").contains(url.getHost()))throw new IOException();
            HttpsURLConnection c=(HttpsURLConnection)url.openConnection();
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(9000);c.setReadTimeout(20000);
            c.setRequestProperty("Accept-Encoding","identity");
            int status=c.getResponseCode();
            if(status==200)return c;
            String location=c.getHeaderField("Location");
            c.disconnect();
            if(status<301||status>308||location==null)throw new IOException();
            url=new URL(url,location);
        }
        throw new IOException();
    }
    static boolean newer(String current,String next)throws Exception{
        if(!next.matches("[0-9]{1,6}([.][0-9]{1,6}){2}"))throw new IOException();
        String[] a=current.split("[.]"),b=next.split("[.]");
        for(int i=0;i<3;i++){
            int diff=Integer.parseInt(b[i])-Integer.parseInt(a[i]);
            if(diff!=0)return diff>0;
        }
        return false;
    }
    static void check(Main a){
        new AlertDialog.Builder(a).setTitle(a.getString(R.string.update_check)).setMessage(a.getString(R.string.update_privacy))
            .setNegativeButton(a.getString(R.string.cancel),null).setPositiveButton(a.getString(R.string.check),(d,w)->{
                a.toast(a.getString(R.string.checking_update));
                queue.execute(()->inspect(a));
            }).show();
    }
    private static void inspect(Main a){
        try{
            HttpsURLConnection c=open("latest/download/update.json");
            ByteArrayOutputStream data=new ByteArrayOutputStream();
            try(InputStream in=c.getInputStream()){
                byte[] b=new byte[2048];int n;
                while((n=in.read(b))!=-1){if(data.size()+n>16384)throw new IOException();data.write(b,0,n);}
            }finally{c.disconnect();}
            String key;
            try(Scanner s=new Scanner(a.getAssets().open("release-key.txt"),"UTF-8")){key=s.nextLine().trim();}
            JSONObject m=new JSONObject(Libtailscale.verifyUpdate(data.toString("UTF-8"),key));
            if(!"perceptleap-net".equals(m.getString("name")))throw new IOException();
            String v=m.getString("version"),file="IsletLink-Android-"+v+"-arm64.apk";
            if(!newer(a.getPackageManager().getPackageInfo(a.getPackageName(),0).versionName,v)||!m.getJSONObject("assets").has(file)){
                a.runOnUiThread(()->a.toast(a.getString(R.string.up_to_date)));return;
            }
            JSONObject asset=m.getJSONObject("assets").getJSONObject(file);
            int size=asset.getInt("size");
            String hash=asset.getString("sha256");
            if(size<=0||size>150*1024*1024||!hash.matches("[0-9a-f]{64}"))throw new IOException();
            a.runOnUiThread(()->{
                if(a.isDestroyed()||a.isFinishing())return;
                new AlertDialog.Builder(a).setTitle(a.getString(R.string.update_version,v)).setMessage(a.getString(R.string.update_size,(size+1048575)/1048576))
                    .setNegativeButton(a.getString(R.string.cancel),null).setPositiveButton(a.getString(R.string.download),(d,w)->{
                        a.toast(a.getString(R.string.downloading));
                        queue.execute(()->download(a,v,file,size,hash));
                    }).show();
            });
        }catch(Exception e){a.runOnUiThread(()->a.toast(a.getString(R.string.update_failed)));}
    }
    @SuppressWarnings("deprecation")
    private static void download(Main a,String v,String file,int size,String hash){
        File tmp=new File(a.getCacheDir(),"upgrade.part.apk");
        try{
            HttpsURLConnection c=open("download/v"+v+"/"+file);
            MessageDigest digest=MessageDigest.getInstance("SHA-256");
            int count=0;
            try(InputStream in=c.getInputStream();OutputStream out=new FileOutputStream(tmp)){
                byte[] buf=new byte[65536];int n;
                while((n=in.read(buf))!=-1){
                    count+=n;if(count>size)throw new IOException();
                    out.write(buf,0,n);digest.update(buf,0,n);
                }
            }finally{c.disconnect();}
            StringBuilder got=new StringBuilder();
            for(byte b:digest.digest())got.append(String.format(Locale.US,"%02x",b&255));
            if(count!=size||!hash.equals(got.toString()))throw new IOException();
            PackageManager pm=a.getPackageManager();
            PackageInfo pack=pm.getPackageArchiveInfo(tmp.getPath(),PackageManager.GET_SIGNATURES);
            PackageInfo self=pm.getPackageInfo(a.getPackageName(),PackageManager.GET_SIGNATURES);
            if(pack==null||!self.packageName.equals(pack.packageName)||pack.versionCode<=self.versionCode||
                !v.equals(pack.versionName)||self.signatures==null||self.signatures.length!=1||
                !Arrays.equals(pack.signatures,self.signatures)||!tmp.renameTo(UpdateFile.apk(a)))throw new IOException();
            a.runOnUiThread(()->install(a));
        }catch(Exception e){a.runOnUiThread(()->a.toast(a.getString(R.string.download_failed)));}
        finally{tmp.delete();}
    }
    static void install(Main a){
        if(a.isDestroyed()||a.isFinishing())return;
        try{
            if(!a.getPackageManager().canRequestPackageInstalls()){
                a.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+a.getPackageName())),12);return;
            }
            a.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(UpdateFile.URI,"application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        }catch(Exception e){a.toast(a.getString(R.string.install_denied));}
    }
}
