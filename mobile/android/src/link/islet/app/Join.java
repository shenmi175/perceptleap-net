package link.islet.app;

import java.net.*;
import java.io.*;
import java.security.SecureRandom;
import java.util.*;
import java.util.regex.*;
import org.json.*;
import javax.net.ssl.HttpsURLConnection;
import libtailscale.Libtailscale;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Guest only. A reader signs catalog requests, never enrollment or administration. */
final class Join {
    static final Pattern LINK=Pattern.compile("isletlink://pair/([a-z0-9.-]+)/([0-9]{9})/([a-f0-9]{64})#((?:[0-9]{6}|[2-9A-HJ-NP-Z]{8}|[2-9A-HJ-NP-Z]{12}))",Pattern.CASE_INSENSITIVE);
    static final Pattern GROUP=Pattern.compile("([a-z0-9.-]+)/([2-9A-HJ-NP-Z]{4}-?[2-9A-HJ-NP-Z]{4}-?[2-9A-HJ-NP-Z]{4})",Pattern.CASE_INSENSITIVE);
    static final Pattern HOST=Pattern.compile("(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}");
    static final SecureRandom RNG=new SecureRandom();
    final String host,origin,code;
    String number;
    String pin;
    byte[] seed;
    String ticket;
    int protocol=1;
    boolean reader;
    long expires;
    static String random(int n){
        byte[] b=new byte[n];RNG.nextBytes(b);
        StringBuilder s=new StringBuilder();
        for(byte v:b)s.append(String.format(Locale.US,"%02x",v&255));
        return s.toString();
    }
    Join(String input,String manual,boolean pair) {
        String target=input.trim().replace("\u200b","").replace("\ufeff","");
        Matcher m=LINK.matcher(target),group=GROUP.matcher(target);
        if(pair&&group.matches()){
            host=group.group(1).toLowerCase(Locale.US);number="000000000";pin="";
            code=group.group(2).replace("-","").toUpperCase(Locale.US);
        }else if(pair&&m.matches()){
            host=m.group(1).toLowerCase(Locale.US);number=m.group(2);
            pin=m.group(3).toLowerCase(Locale.US);code=m.group(4).toUpperCase(Locale.US);
        }else{
            String[] parts=target.split("@",-1);
            if(parts.length>2||pair&&(parts.length!=2||!parts[0].matches("[0-9]{9}")))throw new IllegalArgumentException();
            host=parts[parts.length-1].toLowerCase(Locale.US).replaceFirst("^https://","").replaceFirst("/$","");
            number=pair?parts[0]:"";pin="";
            code=pair?manual.replaceAll("[-\\s]","").toUpperCase(Locale.US):"";
            if(pair&&!code.matches("(?:[0-9]{6}|[2-9A-HJ-NP-Z]{8}|[2-9A-HJ-NP-Z]{12})"))throw new IllegalArgumentException();
        }
        if(host.length()>253||!HOST.matcher(host).matches())throw new IllegalArgumentException();
        origin="https://"+host;
    }
    private Join(String server,String id){
        origin=server;host=server.substring(8);number=id;code="";pin="";
    }
    boolean pairing(){return !number.isEmpty();}
    private String request(String route,JSONObject body)throws Exception{
        HttpsURLConnection c=(HttpsURLConnection)new URL(origin+"/_islet/devices/"+route).openConnection();
        c.setInstanceFollowRedirects(false);c.setUseCaches(false);c.setConnectTimeout(8000);c.setReadTimeout(10000);
        try{
            if(body!=null){
                c.setRequestMethod("POST");c.setDoOutput(true);
                c.setRequestProperty("Content-Type","application/json");c.setRequestProperty("X-Islet-Client","android");
                try(OutputStream out=c.getOutputStream()){out.write(body.toString().getBytes(UTF_8));}
            }
            int status=c.getResponseCode();
            if(status!=200||c.getContentType()==null||!c.getContentType().startsWith("application/json"))
                {
                    String reason=status==410?"ended":status==403?"denied":status==429?"limit":"service";
                    if(status==403)try(InputStream err=c.getErrorStream()){
                        byte[] data=new byte[512];
                        int n=err==null?0:err.read(data);
                        if(n>0){
                            String code=new JSONObject(new String(data,0,n,UTF_8)).optString("error");
                            if("proof".equals(code)||"code".equals(code)||"forbidden".equals(code))reason=code;
                        }
                    }catch(Exception ignored){}
                    throw new IOException(reason);
                }
            try(InputStream in=c.getInputStream()){
                int limit=body!=null&&"directory".equals(body.optString("action"))?131072:8192;
                if(c.getContentLengthLong()>limit)throw new IOException("size");
                byte[] buf=new byte[limit+1];int used=0,n;
                while(used<buf.length&&(n=in.read(buf,used,buf.length-used))>0)used+=n;
                if(used==buf.length)throw new IOException("size");
                return new String(buf,0,used,UTF_8);
            }
        }finally{c.disconnect();}
    }
    void discover(String saved)throws Exception{
        if(!saved.isEmpty()&&!pin.isEmpty()&&!saved.equals(pin))throw new IOException("trust");
        String nonce=random(32);
        String raw=request("discovery?nonce="+nonce,null);
        try{pin=Libtailscale.verifySite(raw,host,nonce,saved.isEmpty()?pin:saved);}
        catch(Exception e){throw new IOException("first".equals(e.getMessage())?"first":"trust");}
        JSONObject signed=new JSONObject(new JSONObject(raw).getString("payload"));
        JSONObject caps=signed.optJSONObject("capabilities");
        if(caps!=null){
            protocol=caps.optInt("pair",1);
            reader=pairing()&&caps.optInt("directory")==1;
            if(pairing()&&(!caps.optBoolean("android")||protocol<1))throw new IOException("forbidden");
        }
    }
    JSONObject send(String op,String auth,String name)throws Exception{
        JSONObject cmd=new JSONObject().put("op",op).put("origin",origin).put("time",System.currentTimeMillis()).put("nonce",random(24));
        JSONObject body=new JSONObject().put("action",op).put("number",number);
        if(op.equals("reserve")){
            seed=Libtailscale.pairSeed();
            body.put("code",code);cmd.put("number",number);
            if(reader)cmd.put("directory","catalog-v1");
        }else{
            cmd.put("ticket",ticket);body.put("ticket",ticket);
            if(op.equals("attach"))cmd.put("retry",protocol>=2).put("authId",auth).put("name",name).put("os","android");
        }
        body.put("proof",new JSONObject(Libtailscale.pairProof(seed,cmd.toString())));
        JSONObject result=new JSONObject(request("pair",body));
        if(!result.getBoolean("ok"))throw new IOException("service");
        if(op.equals("reserve")){
            if(number.equals("000000000")){
                number=result.getString("number");
                if(!number.matches("[1-9][0-9]{8}"))throw new IOException("service");
            }
            ticket=result.getString("ticket");expires=result.getLong("until");
            if(!ticket.matches("[a-f0-9]{48}"))throw new IOException("service");
        }
        return result;
    }
    // No link, human code, browser URL or account credentials are persisted.
    void checkpoint(Engine engine,String auth)throws Exception{
        JSONObject v=new JSONObject().put("origin",origin).put("number",number).put("ticket",ticket)
            .put("seed",Base64.getEncoder().encodeToString(seed)).put("expires",expires)
            .put("protocol",protocol).put("reader",reader).put("pin",pin).put("auth",auth);
        engine.encryptToPref("pending-pair",v.toString());
    }
    static Join restore(Engine engine,JSONObject v)throws Exception{
        if(!engine.origin.equals(v.getString("origin")))throw new IOException("trust");
        Join j=new Join(engine.origin,v.getString("number"));
        if(!j.number.matches("[0-9]{9}"))throw new IOException("trust");
        j.seed=Base64.getDecoder().decode(v.getString("seed"));
        j.ticket=v.getString("ticket");j.protocol=v.optInt("protocol",1);
        j.expires=v.getLong("expires");j.reader=v.optBoolean("reader");j.pin=v.optString("pin","");
        return j;
    }
    void accept(Engine engine)throws Exception{
        ticket=null;
        if(reader&&seed!=null){
            JSONObject v=new JSONObject().put("origin",origin).put("pin",pin)
                .put("seed",Base64.getEncoder().encodeToString(seed));
            engine.encryptToPref("directory-reader",v.toString());
            reader=false;
        }
        engine.encryptToPref("pending-pair","");
    }
    static JSONArray directory(Tunnel t)throws Exception{
        Engine e=t.engine;
        if(e==null||t!=Tunnel.active||t.ending||!t.tun)throw new IOException("offline");
        JSONObject v=new JSONObject(e.decryptFromPref("directory-reader"));
        if(!e.origin.equals(v.getString("origin"))||!v.getString("pin").matches("[a-f0-9]{64}")||
            !v.getString("pin").equals(Tunnel.prefs(t).getString("pin","")))throw new IOException("trust");
        JSONObject s=e.status(),self=s.getJSONObject("Self");
        if(!"Running".equals(s.optString("BackendState"))||!self.optBoolean("Online"))throw new IOException("offline");
        String id=self.getString("ID");
        JSONObject cmd=new JSONObject().put("op","directory").put("scope","catalog-v1").put("origin",e.origin)
            .put("id",id).put("time",System.currentTimeMillis()).put("nonce",random(24));
        byte[] key=Base64.getDecoder().decode(v.getString("seed"));
        JSONObject body=new JSONObject().put("action","directory");
        try{body.put("proof",new JSONObject(Libtailscale.pairProof(key,cmd.toString())));}
        finally{Arrays.fill(key,(byte)0);}
        String raw=new Join(e.origin,"").request("pair",body);
        JSONObject dns=Tunnel.dns(t)?e.call("GET","dns-config",null):new JSONObject();
        String fresh=e.status().toString();
        if(t!=Tunnel.active||!t.tun||t.ending)throw new IOException("offline");
        return new JSONArray(Libtailscale.projectServices(raw,fresh,dns.toString(),id));
    }
    void release(){
        if(ticket!=null)try{send("withdraw","","");}catch(Exception ignored){}
        if(seed!=null)Arrays.fill(seed,(byte)0);
        ticket=null;
    }
}
