package link.islet.app;

import android.content.Context;
import android.content.pm.*;
import android.os.Build;
import org.json.*;
import java.io.*;
import java.util.*;
import libtailscale.Libtailscale;
import static link.islet.app.UpdateTransfer.*;

/** Never select the first APK on a release. The signed version selects one exact asset. */
final class AndroidRelease {
    final String version,sha256;
    final int size;
    AndroidRelease(String version,int size,String sha256){
        this.version=version;this.size=size;this.sha256=sha256;
    }
    String name(){return fileName(version);}
    static String fileName(String version){return "IsletLink-Android-"+version+"-arm64.apk";}
    String asset(){return "download/v"+version+"/"+name();}
    static AndroidRelease verifyManifest(Context context,String raw)throws Failure{
        if(raw.isEmpty()||raw.length()>MAX_MANIFEST)throw new Failure(Issue.TRUST);
        try(Scanner key=new Scanner(context.getAssets().open("release-key.txt"),"UTF-8")){
            String payload=Libtailscale.verifyUpdate(raw,key.nextLine().trim());
            return parseTrusted(new JSONObject(payload));
        }catch(Failure e){throw e;}
        catch(Exception|LinkageError e){throw new Failure(Issue.TRUST);}
    }
    static AndroidRelease parseTrusted(JSONObject data)throws Failure{
        try{
            if(!"perceptleap-net".equals(data.getString("name")))throw new Failure(Issue.TRUST);
            String version=data.getString("version");
            if(!valid(version))throw new Failure(Issue.TRUST);
            JSONObject assets=data.getJSONObject("assets");
            if(!assets.has(fileName(version)))throw new Failure(Issue.UNAVAILABLE);
            JSONObject item=assets.getJSONObject(fileName(version));
            Object bytes=item.get("size");
            if(!(bytes instanceof Integer||bytes instanceof Long))throw new Failure(Issue.TRUST);
            long size=((Number)bytes).longValue();
            String hash=item.getString("sha256");
            if(size<=0||size>MAX_APK||!hash.matches("[0-9a-f]{64}"))throw new Failure(Issue.TRUST);
            return new AndroidRelease(version,(int)size,hash);
        }catch(JSONException e){throw new Failure(Issue.TRUST);}
    }
    private static boolean valid(String version){
        return version!=null&&version.matches("(?:0|[1-9][0-9]{0,5})(?:[.](?:0|[1-9][0-9]{0,5})){2}");
    }
    static boolean newer(String current,String next)throws IOException{
        if(!valid(current)||!valid(next))throw new Failure(Issue.TRUST);
        String[] a=current.split("[.]"),b=next.split("[.]");
        for(int i=0;i<3;i++){
            int diff=Integer.parseInt(b[i])-Integer.parseInt(a[i]);
            if(diff!=0)return diff>0;
        }
        return false;
    }
    @SuppressWarnings("deprecation")
    private static Signature[] signatures(PackageInfo pkg){
        if(Build.VERSION.SDK_INT>=28)
            return pkg.signingInfo==null?null:pkg.signingInfo.getApkContentsSigners();
        return pkg.signatures;
    }
    @SuppressWarnings("deprecation")
    private static long code(PackageInfo pkg){return Build.VERSION.SDK_INT>=28?pkg.getLongVersionCode():pkg.versionCode;}
    @SuppressWarnings("deprecation")
    void verifyPackage(Context c,File file)throws Failure{
        UpdateTransfer.verify(file,size,sha256);
        try{
            int flag=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
            PackageManager pm=c.getPackageManager();
            PackageInfo pkg=pm.getPackageArchiveInfo(file.getAbsolutePath(),flag);
            PackageInfo self=pm.getPackageInfo(c.getPackageName(),flag);
            Signature[] local=signatures(self);
            if(pkg==null||!self.packageName.equals(pkg.packageName)||!version.equals(pkg.versionName)||
                    !newer(self.versionName,version)||code(pkg)<=code(self)||local==null||local.length!=1||
                    !Arrays.equals(local,signatures(pkg)))throw new Failure(Issue.PACKAGE);
        }catch(Exception ex){throw new Failure(Issue.PACKAGE);}
    }
}
