package link.islet.app;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import javax.net.ssl.*;

/** GitHub transport only. Never send a site URL, credentials or a device identifier. */
final class UpdateTransfer {
    static final String ROOT="https://github.com/shenmi175/perceptleap-net/releases/";
    static final int MAX_APK=150*1024*1024, MAX_MANIFEST=16384;
    enum Issue { NETWORK, TIMEOUT, TRUST, PACKAGE, DIGEST, SPACE, STORAGE, SOURCE, RATE, UNAVAILABLE }
    static final class Failure extends IOException {
        final Issue issue;
        Failure(Issue problem){super(problem.name());issue=problem;}
    }
    interface Progress {void changed(int count);}
    interface Connection {HttpURLConnection open(URL url)throws IOException;}
    private final Connection transport;
    private volatile boolean paused;
    private volatile HttpURLConnection active;
    UpdateTransfer(){this(url->(HttpsURLConnection)url.openConnection());}
    UpdateTransfer(Connection transport){this.transport=transport;}

    static boolean trusted(URL url){
        if(!"https".equals(url.getProtocol())||url.getUserInfo()!=null||url.getPort()!=-1||url.getRef()!=null)return false;
        String host=url.getHost();
        return "github.com".equals(host)&&url.toString().startsWith(ROOT)||
                "release-assets.githubusercontent.com".equals(host)||"objects.githubusercontent.com".equals(host);
    }
    void pause(){
        paused=true;
        HttpURLConnection c=active;
        if(c!=null)new Thread(c::disconnect,"islet-update-pause").start();
    }
    boolean paused(){return paused;}
    private void requested()throws InterruptedIOException{
        if(paused)throw new InterruptedIOException();
    }
    private HttpURLConnection open(String path,long offset)throws IOException{
        URL url=new URL(ROOT+path);
        for(int hop=0;hop<=4;hop++){
            requested();
            if(!trusted(url))throw new Failure(Issue.TRUST);
            HttpURLConnection c=transport.open(url);
            active=c;
            boolean keep=false;
            try{
                requested();
                c.setInstanceFollowRedirects(false);c.setUseCaches(false);
                c.setConnectTimeout(10000);c.setReadTimeout(22000);
                c.setRequestProperty("Accept-Encoding","identity");
                c.setRequestProperty("Cache-Control","no-cache");
                if(offset>0)c.setRequestProperty("Range","bytes="+offset+"-");
                int status=c.getResponseCode();
                if(status==200||status==206&&offset>0){keep=true;return c;}
                if(status==429)throw new Failure(Issue.RATE);
                if(status>=500)throw new IOException("gateway");
                if(status==404)throw new Failure(Issue.UNAVAILABLE);
                if(status!=301&&status!=302&&status!=303&&status!=307&&status!=308)throw new Failure(Issue.SOURCE);
                String location=c.getHeaderField("Location");
                if(location==null)throw new Failure(Issue.SOURCE);
                url=new URL(url,location);
            }finally{if(!keep)close(c);}
        }
        throw new Failure(Issue.TRUST);
    }
    private void close(HttpURLConnection c){active=null;c.disconnect();}
    private boolean retry(IOException e,int attempt){
        return attempt==0&&!paused&&!(e instanceof Failure)&&!(e instanceof SSLException)&&!(e instanceof ProtocolException);
    }
    static Issue issue(Exception e){
        if(e instanceof Failure)return ((Failure)e).issue;
        if(e instanceof SSLException)return Issue.TRUST;
        if(e instanceof SocketTimeoutException)return Issue.TIMEOUT;
        if(e instanceof IOException)return Issue.NETWORK;
        return Issue.SOURCE;
    }
    String manifest()throws IOException{
        for(int attempt=0;;attempt++){
            try{
                HttpURLConnection c=open("latest/download/update.json",0);
                try(InputStream in=c.getInputStream();ByteArrayOutputStream raw=new ByteArrayOutputStream()){
                    byte[] buf=new byte[2048];
                    for(int n;(n=in.read(buf))!=-1;){
                        if(raw.size()+n>MAX_MANIFEST)throw new Failure(Issue.TRUST);
                        raw.write(buf,0,n);
                    }
                    if(c.getContentLengthLong()>raw.size())throw new EOFException();
                    return raw.toString(StandardCharsets.UTF_8.name());
                }finally{close(c);}
            }catch(IOException e){if(!retry(e,attempt))throw e;}
        }
    }
    void download(String path,File part,int size,Progress progress)throws IOException{
        if(size<=0||size>MAX_APK)throw new Failure(Issue.SOURCE);
        for(int attempt=0;;attempt++){
            try{
                requested();
                long offset=part.length();
                if(offset>size){if(!part.delete())throw new Failure(Issue.STORAGE);offset=0;}
                if(offset==size)return;
                HttpURLConnection c=open(path,offset);
                try{
                    boolean append=c.getResponseCode()==206;
                    if(!append)offset=0; // A server may ignore Range. Restart, never concatenate.
                    if(append&&!Objects.equals("bytes "+offset+"-"+(size-1)+"/"+size,c.getHeaderField("Content-Range")))
                        throw new Failure(Issue.SOURCE);
                    long length=c.getContentLengthLong();
                    if(length>=0&&length!=size-offset)throw new Failure(Issue.DIGEST);
                    long free=part.getParentFile().getUsableSpace();
                    if(free>0&&free+(append?0:part.length())<size-offset+1024*1024)throw new Failure(Issue.SPACE);
                    int count=(int)offset;
                    try(InputStream in=c.getInputStream();OutputStream out=output(part,append)){
                        byte[] buf=new byte[65536];
                        progress.changed(count);
                        for(int n;(n=in.read(buf))!=-1;){
                            requested();
                            if(n>size-count)throw new Failure(Issue.DIGEST);
                            try{out.write(buf,0,n);}catch(IOException err){throw new Failure(Issue.STORAGE);}
                            count+=n;progress.changed(count);
                        }
                        if(count!=size)throw new EOFException();
                    }
                    requested();return;
                }finally{close(c);}
            }catch(IOException e){if(!retry(e,attempt))throw e;}
        }
    }
    private static FileOutputStream output(File dest,boolean append)throws Failure{
        try{return new FileOutputStream(dest,append);}
        catch(IOException ex){throw new Failure(Issue.STORAGE);}
    }
    static void verify(File file,int size,String expected)throws Failure{
        if(!file.isFile()||file.length()!=size)throw new Failure(Issue.DIGEST);
        try(InputStream input=new FileInputStream(file)){
            MessageDigest digest=MessageDigest.getInstance("SHA-256");
            byte[] buf=new byte[65536];
            for(int n;(n=input.read(buf))!=-1;)digest.update(buf,0,n);
            StringBuilder got=new StringBuilder();
            for(byte b:digest.digest())got.append(String.format(Locale.ROOT,"%02x",b&255));
            if(!expected.contentEquals(got))throw new Failure(Issue.DIGEST);
        }catch(Failure e){throw e;}
        catch(Exception e){throw new Failure(Issue.STORAGE);}
    }
}
