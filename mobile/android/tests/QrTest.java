package link.islet.app;

import java.nio.file.*;
import java.util.List;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

public final class QrTest {
    public static void main(String[] args)throws Exception{
        List<String> rows=Files.readAllLines(Paths.get(args[0]));
        int n=rows.size(),side=196;
        int[] pixels=new int[side*side];
        for(int i=0;i<pixels.length;i++){
            int y=i/side*(n+8)/side-4,x=i%side*(n+8)/side-4;
            pixels[i]=(x>=0&&x<n&&y>=0&&y<n&&rows.get(y).charAt(x)=='1')?0:0xffffff;
        }
        String link=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(side,side,pixels)))).getText();
        Join j=new Join(link,"",true);
        if(!j.number.equals("000000000")||!j.host.equals("net.test.org")||!j.pin.equals("ab".repeat(32))||!j.code.equals("ABCDEFGH2345"))throw new AssertionError();
        System.out.println("Desktop QR -> ZXing -> Android Join OK");
    }
}
