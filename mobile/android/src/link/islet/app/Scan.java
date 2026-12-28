package link.islet.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.hardware.Camera;
import android.os.Bundle;
import android.view.*;
import android.widget.*;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.util.concurrent.*;

@SuppressWarnings("deprecation")
public final class Scan extends Activity implements SurfaceHolder.Callback {
    Camera camera;
    final ExecutorService worker=Executors.newSingleThreadExecutor();
    SurfaceView preview;
    TextView hint;
    @Override protected void attachBaseContext(Context base){
        super.attachBaseContext(AppLanguage.localized(base));
    }
    public void onCreate(Bundle b){
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        FrameLayout root=new FrameLayout(this);
        preview=new SurfaceView(this);
        root.addView(preview);
        hint=new TextView(this);hint.setText(getString(R.string.scan_hint));hint.setGravity(Gravity.CENTER);
        hint.setPadding(24,48,24,56);hint.setTextColor(0xffffffff);hint.setBackgroundColor(0xaa000000);
        root.addView(hint,new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM));
        setContentView(root);preview.getHolder().addCallback(this);
    }
    void begin(){
        if(camera!=null||!preview.getHolder().getSurface().isValid())return;
        try{
            camera=Camera.open();
            Camera.Parameters p=camera.getParameters();
            if(p.getSupportedFocusModes().contains("continuous-picture"))p.setFocusMode("continuous-picture");
            camera.setParameters(p);camera.setDisplayOrientation(90);camera.setPreviewDisplay(preview.getHolder());
            camera.startPreview();frame();
        }catch(Exception e){Toast.makeText(this,getString(R.string.no_camera),Toast.LENGTH_SHORT).show();finish();}
    }
    void frame(){
        if(camera==null||isFinishing())return;
        camera.setOneShotPreviewCallback((data,c)->{
            if(c!=camera||data==null)return;
            Camera.Size sz=c.getParameters().getPreviewSize();
            worker.execute(()->{
                try{
                    LuminanceSource src=new PlanarYUVLuminanceSource(data,sz.width,sz.height,0,0,sz.width,sz.height,false);
                    String value=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(src))).getText().trim();
                    if(Join.LINK.matcher(value).matches()){
                        runOnUiThread(()->{if(camera==c){setResult(RESULT_OK,new Intent().putExtra("link",value));finish();}});return;
                    }
                    runOnUiThread(()->hint.setText(getString(R.string.invalid_qr)));
                }catch(Exception ignored){}
                preview.postDelayed(()->{if(camera==c)frame();},160);
            });
        });
    }
    void release(){if(camera!=null){camera.stopPreview();camera.release();camera=null;}}
    public void surfaceCreated(SurfaceHolder h){begin();}
    public void surfaceChanged(SurfaceHolder h,int f,int w,int t){}
    public void surfaceDestroyed(SurfaceHolder h){release();}
    protected void onResume(){super.onResume();begin();}
    protected void onPause(){release();super.onPause();}
    protected void onDestroy(){worker.shutdownNow();super.onDestroy();}
}
