package link.islet.app;

import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;

public final class UpdateFile extends ContentProvider {
    static final Uri URI=Uri.parse("content://link.islet.app.updates/update.apk");
    static File apk(Context c){return new File(c.getCacheDir(),"verified.apk");}
    public boolean onCreate(){return true;}
    public String getType(Uri u){return URI.equals(u)?"application/vnd.android.package-archive":null;}
    public ParcelFileDescriptor openFile(Uri u,String mode)throws FileNotFoundException{
        if(!URI.equals(u)||!"r".equals(mode))throw new FileNotFoundException();
        return ParcelFileDescriptor.open(apk(getContext()),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    public Cursor query(Uri u,String[] projection,String where,String[] args,String order){
        if(!URI.equals(u))return null;
        MatrixCursor c=new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE});
        c.addRow(new Object[]{"IsletLink.apk",apk(getContext()).length()});return c;
    }
    public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
    public int update(Uri u,ContentValues v,String w,String[] a){throw new UnsupportedOperationException();}
    public int delete(Uri u,String w,String[] a){throw new UnsupportedOperationException();}
}
