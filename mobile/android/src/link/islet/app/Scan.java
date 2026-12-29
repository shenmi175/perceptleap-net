package link.islet.app;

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
public final class Scan extends AppUi implements SurfaceHolder.Callback {
    Camera camera;
    final ExecutorService worker=Executors.newSingleThreadExecutor();
    SurfaceView preview;
    TextView hint;
    private boolean visible;
    public void onCreate(Bundle b){
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        palette();
        FrameLayout root=new FrameLayout(this);
        root.setBackgroundColor(android.graphics.Color.BLACK);
        preview=new SurfaceView(this);
        root.addView(preview);
        hint=new TextView(this);hint.setText(getString(R.string.scan_hint));hint.setGravity(Gravity.CENTER);
        hint.setTextSize(16);hint.setPadding(dp(16),dp(18),dp(16),dp(18));
        hint.setTextColor(0xffffffff);hint.setBackgroundColor(0xbb000000);
        hint.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(hint,new FrameLayout.LayoutParams(MATCH,WRAP,Gravity.BOTTOM));
        ImageButton back=iconButton(R.drawable.ic_arrow_back,tr(R.string.back),v->finish());
        back.setBackground(shape(0xbb000000,24,false));
        back.setColorFilter(0xffffffff);
        FrameLayout.LayoutParams pos=new FrameLayout.LayoutParams(dp(48),dp(48),Gravity.TOP|Gravity.START);
        pos.topMargin=dp(12);pos.setMarginStart(dp(12));root.addView(back,pos);
        if(android.os.Build.VERSION.SDK_INT>=30)root.setOnApplyWindowInsetsListener((view,insets)->{
            android.graphics.Insets bars=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
            view.setPadding(bars.left,bars.top,bars.right,bars.bottom);
            return WindowInsets.CONSUMED;
        });
        setContentView(root);preview.getHolder().addCallback(this);
    }
    void begin(){
        if(!visible||camera!=null||!preview.getHolder().getSurface().isValid())return;
        try{
            int id=0;
            Camera.CameraInfo info=new Camera.CameraInfo();
            for(int i=0;i<Camera.getNumberOfCameras();i++){
                Camera.getCameraInfo(i,info);
                if(info.facing==Camera.CameraInfo.CAMERA_FACING_BACK){id=i;break;}
            }
            Camera.getCameraInfo(id,info);
            int rotation=getWindowManager().getDefaultDisplay().getRotation()*90;
            int degrees=info.facing==Camera.CameraInfo.CAMERA_FACING_FRONT?
                    (360-(info.orientation+rotation)%360)%360:(info.orientation-rotation+360)%360;
            camera=Camera.open(id);
            Camera.Parameters p=camera.getParameters();
            if(p.getSupportedFocusModes().contains("continuous-picture"))p.setFocusMode("continuous-picture");
            camera.setParameters(p);camera.setDisplayOrientation(degrees);camera.setPreviewDisplay(preview.getHolder());
            camera.startPreview();frame();
        }catch(Exception e){Toast.makeText(this,getString(R.string.no_camera),Toast.LENGTH_SHORT).show();finish();}
    }
    void frame(){
        if(camera==null||isFinishing())return;
        camera.setOneShotPreviewCallback((data,c)->{
            if(!visible||c!=camera||data==null||worker.isShutdown())return;
            Camera.Size sz=c.getParameters().getPreviewSize();
            worker.execute(()->{
                try{
                    LuminanceSource src=new PlanarYUVLuminanceSource(data,sz.width,sz.height,0,0,sz.width,sz.height,false);
                    String value=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(src))).getText().trim();
                    if(Join.LINK.matcher(value).matches()){
                        runOnUiThread(()->{if(camera==c){setResult(RESULT_OK,new Intent().putExtra("link",value));finish();}});return;
                    }
                    runOnUiThread(()->{if(camera==c)hint.setText(getString(R.string.invalid_qr));});
                }catch(Exception ignored){}
                preview.postDelayed(()->{if(camera==c)frame();},160);
            });
        });
    }
    void release(){
        Camera old=camera;camera=null;
        if(old!=null){
            try{old.stopPreview();}catch(RuntimeException ignored){}
            old.release();
        }
    }
    public void surfaceCreated(SurfaceHolder h){begin();}
    public void surfaceChanged(SurfaceHolder h,int f,int w,int t){}
    public void surfaceDestroyed(SurfaceHolder h){release();}
    protected void onResume(){super.onResume();visible=true;begin();}
    protected void onPause(){visible=false;release();super.onPause();}
    protected void onDestroy(){worker.shutdownNow();super.onDestroy();}
}
