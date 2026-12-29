package link.islet.app;

import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.util.*;
import static link.islet.app.UpdateTransfer.*;

/** Deterministic transfer and recovery tests. Never opens a real connection. */
public final class UpdateTransferTest {
    private static final byte[] DATA = {1,2,3,4,5};
    private static final String SHA = "74f81fe167d99b4cb41d6d0ccda82278caee9f3e2f25d5e5a3936ff3dcec60d0";
    private static final class Reply extends HttpURLConnection {
        private final int status;
        private final byte[] data;
        private final String header;
        private final long length;
        boolean closed;
        Reply(int code,byte[] bytes,String metadata,long length){
            super(null);status=code;data=bytes;header=metadata;this.length=length;
        }
        public int getResponseCode(){return status;}
        public void disconnect(){closed=true;}
        public boolean usingProxy(){return false;}
        public void connect(){}
        public String getHeaderField(String name){return header;}
        public InputStream getInputStream(){return new ByteArrayInputStream(data);}
        public long getContentLengthLong(){return length;}
    }
    private static final class Queue implements Connection {
        final Deque<Reply> pending=new ArrayDeque<>();
        Queue(Reply... replies){pending.addAll(Arrays.asList(replies));}
        public HttpURLConnection open(URL url){
            assert trusted(url);
            return pending.remove();
        }
    }
    interface Work {void run()throws Exception;}
    static void fails(Issue issue,Work work)throws Exception{
        try{work.run();throw new AssertionError("missing "+issue);}
        catch(Failure e){assert e.issue==issue:e.issue;}
    }
    public static void main(String[] args)throws Exception{
        Traffic traffic=new Traffic();
        traffic.update("first",1000,Map.of("a",new long[]{100,150}));
        assert traffic.rxRate<0&&traffic.rx==100;
        traffic.update("first",5000,Map.of("a",new long[]{900,950},"b",new long[]{4000,1000}));
        assert traffic.rxRate==200&&traffic.txRate==200&&traffic.rx==4900&&traffic.tx==1950;
        traffic.update("first",9000,Map.of("b",new long[]{1,1}));
        assert traffic.rxRate<0;
        traffic.update("first",30000,Map.of("b",new long[]{5000,5000}));
        assert traffic.rxRate<0;
        traffic.update("second",34000,Map.of("b",new long[]{9000,7000}));
        assert traffic.rxRate<0;
        traffic.clear();
        assert !traffic.measured&&traffic.rx==0&&traffic.tx==0&&traffic.rxRate<0;
        assert Updater.due(86400001L,0,0);
        assert !Updater.due(86400001L,5000L,0);
        assert !Updater.due(86400001L,0,86390000L);
        assert Updater.due(86400001L,90000000L,90000000L);
        for(String v:List.of("1.2.0-beta","1.9999999.1","01.2.3","1.2.","1.2","1.1.0/other"))
            fails(Issue.TRUST,()->Updater.newer("0.36.0",v));
        assert trusted(new URL(ROOT+"latest/download/update.json"));
        assert trusted(new URL("https://release-assets.githubusercontent.com/asset"));
        for(String url:List.of("http://github.com/","https://github.com/example/repo/releases/",
                "https://github.com.example.org/test","https://objects.githubusercontent.com:7777/x",
                "https://name@objects.githubusercontent.com/asset","https://objects.githubusercontent.com/a#token")){
            assert !trusted(new URL(url));
            fails(Issue.TRUST,()->new UpdateTransfer(new Queue(new Reply(302,null,url,0))).manifest());
        }
        fails(Issue.RATE,()->new UpdateTransfer(new Queue(new Reply(429,null,null,0))).manifest());
        fails(Issue.UNAVAILABLE,()->new UpdateTransfer(new Queue(new Reply(404,null,null,0))).manifest());
        fails(Issue.TRUST,()->new UpdateTransfer(new Queue(new Reply(200,new byte[MAX_MANIFEST+1],null,-1))).manifest());
        assert "ok".equals(new UpdateTransfer(new Queue(new Reply(503,null,null,0),
                new Reply(302,null,"https://objects.githubusercontent.com/ok",0),
                new Reply(200,"ok".getBytes(),null,-1))).manifest());
        Path directory=Files.createTempDirectory("islet-transfer-");
        File file=directory.resolve("transfer.part.apk").toFile();
        try{
            Reply interrupted=new Reply(200,new byte[]{1,2},null,5);
            Reply resumed=new Reply(206,new byte[]{3,4,5},"bytes 2-4/5",3);
            List<Integer> progress=new ArrayList<>();
            new UpdateTransfer(new Queue(interrupted,resumed)).download("download/v1/a",file,5,progress::add);
            assert interrupted.closed&&resumed.closed;
            assert progress.equals(List.of(0,2,2,5));
            assert "bytes=2-".equals(resumed.getRequestProperty("Range"));
            verify(file,5,SHA);
            fails(Issue.DIGEST,()->verify(file,4,SHA));
            fails(Issue.DIGEST,()->verify(file,5,"0".repeat(64)));
            Files.write(file.toPath(),new byte[]{1,2});
            fails(Issue.SOURCE,()->new UpdateTransfer(new Queue(new Reply(206,new byte[]{3,4,5},
                    "bytes 1-3/5",3))).download("path",file,5,n->{}));
            assert file.length()==2;
            new UpdateTransfer(new Queue(new Reply(200,DATA,null,-1))).download("path",file,5,n->{});
            verify(file,5,SHA);
            Files.write(file.toPath(),new byte[0]);
            fails(Issue.DIGEST,()->new UpdateTransfer(new Queue(new Reply(200,DATA,null,-1)))
                    .download("path",file,4,n->{}));
            UpdateTransfer paused=new UpdateTransfer(new Queue(new Reply(200,DATA,null,5)));
            try{
                paused.download("path",file,5,n->{if(n==0)paused.pause();});
                throw new AssertionError("pause was ignored");
            }catch(InterruptedIOException expected){assert file.length()==0&&paused.paused();}
        }finally{Files.deleteIfExists(file.toPath());Files.delete(directory);}
        System.out.println("Update manifest transport, retry, pause, resume, offsets and checksum tests passed");
    }
}
