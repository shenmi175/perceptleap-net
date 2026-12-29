package link.islet.app;

import android.content.*;
import android.net.*;
import android.os.Build;
import android.security.keystore.*;
import android.util.Base64;
import java.io.*;
import java.net.*;
import java.security.KeyStore;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.*;
import libtailscale.Libtailscale;
import static java.nio.charset.StandardCharsets.UTF_8;

/** One embedded backend per process. Its local API never listens on a TCP port. */
final class Engine implements libtailscale.AppContext {
    final SharedPreferences store;
    final ConnectivityManager cm;
    final SecretKey key;
    final String origin;
    final libtailscale.Application api;
    volatile Network physical;
    private static Engine instance;
    static synchronized Engine existing(){return instance;}
    static synchronized Engine get(Context context,String host) throws Exception {
        if(instance==null)instance=new Engine(context.getApplicationContext(),host);
        if(!instance.origin.equals("https://"+host))throw new IOException("site");
        return instance;
    }
    private Engine(Context c,String host)throws Exception{
        origin="https://"+host;
        store=c.getSharedPreferences("engine",0);
        cm=c.getSystemService(ConnectivityManager.class);
        KeyStore vault=KeyStore.getInstance("AndroidKeyStore");
        vault.load(null);
        String alias="islet-engine";
        if(!vault.containsAlias(alias)){
            if(!store.getAll().isEmpty())throw new IOException("key missing");
            KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
            gen.init(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes("GCM").setEncryptionPaddings("NoPadding").setKeySize(256).build());
            gen.generateKey();
        }
        key=(SecretKey)vault.getKey(alias,null);
        api=Libtailscale.start(c.getNoBackupFilesDir().getAbsolutePath(),"",false,this);
        cm.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback(){
            public void onLinkPropertiesChanged(Network n,LinkProperties p){publish(n,p);}
            public void onAvailable(Network n){publish(n,cm.getLinkProperties(n));}
            public void onLost(Network n){if(n.equals(physical)){physical=null;Libtailscale.onAndroidNetworkChanged("",0,"","");}}
        });
    }
    private void publish(Network n, LinkProperties p){
        NetworkCapabilities caps=cm.getNetworkCapabilities(n);
        if(p==null||caps==null||caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN))return;
        physical=n;
        String gateway="";
        for(RouteInfo route:p.getRoutes())if(route.isDefaultRoute()&&route.getGateway()!=null){
            gateway=route.getGateway().getHostAddress();
            if(route.getGateway() instanceof Inet4Address)break;
        }
        StringBuilder dns=new StringBuilder();
        for(InetAddress address:p.getDnsServers())dns.append(address.getHostAddress()).append(' ');
        if(p.getDomains()!=null)dns.append("\n").append(p.getDomains());
        Libtailscale.onAndroidNetworkChanged(p.getInterfaceName(),n.getNetworkHandle(),gateway,dns.toString());
    }
    public boolean bindSocketToNetwork(int fd){
        Network net=physical;
        if(net==null)return false;
        try(android.os.ParcelFileDescriptor dup=android.os.ParcelFileDescriptor.fromFd(fd)){
            net.bindSocket(dup.getFileDescriptor());return true;
        }catch(Exception e){return false;}
    }
    public void encryptToPref(String name,String value)throws Exception{
        SharedPreferences.Editor edit=store.edit();
        if(value==null||value.isEmpty())edit.remove(name);
        else{
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE,key);
            cipher.updateAAD(name.getBytes(UTF_8));
            edit.putString(name,Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP)+"."+
                Base64.encodeToString(cipher.doFinal(value.getBytes(UTF_8)),Base64.NO_WRAP));
        }
        if(!edit.commit())throw new IOException("write");
    }
    public String decryptFromPref(String name)throws Exception{
        String value=store.getString(name,null);
        if(value==null)return "";
        int split=value.indexOf('.');
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(128,Base64.decode(value.substring(0,split),0)));
        cipher.updateAAD(name.getBytes(UTF_8));
        return new String(cipher.doFinal(Base64.decode(value.substring(split+1),0)),UTF_8);
    }
    public String getStateStoreKeysJSON(){
        JSONArray out=new JSONArray();
        for(String k:store.getAll().keySet())if(k.startsWith("statestore-"))out.put(k.substring(11));
        return out.toString();
    }
    public String getInterfacesAsJson()throws Exception{
        JSONArray out=new JSONArray();
        for(NetworkInterface n:Collections.list(NetworkInterface.getNetworkInterfaces()))try{
            JSONArray addresses=new JSONArray();
            for(InterfaceAddress a:n.getInterfaceAddresses())if(a.getAddress()!=null)
                addresses.put(new JSONObject().put("ip",a.getAddress().getHostAddress()).put("prefixLen",a.getNetworkPrefixLength()));
            out.put(new JSONObject().put("name",n.getName()).put("index",n.getIndex()).put("mtu",n.getMTU())
                .put("up",n.isUp()).put("broadcast",n.supportsMulticast()).put("multicast",n.supportsMulticast())
                .put("loopback",n.isLoopback()).put("pointToPoint",n.isPointToPoint()).put("addrs",addresses));
        }catch(Exception ignored){}
        return out.toString();
    }
    static final class Body implements libtailscale.InputStream {
        byte[] bytes;
        Body(JSONObject obj){bytes=obj.toString().getBytes(UTF_8);}
        public byte[] read(){byte[] b=bytes;bytes=null;return b;}
        public void close(){bytes=null;}
    }
    JSONObject call(String method,String path,JSONObject body)throws Exception{
        libtailscale.LocalAPIResponse res=api.callLocalAPI(15000,method,"/localapi/v0/"+path,body==null?null:new Body(body));
        byte[] raw=res.bodyBytes();
        if(res.statusCode()>=400)throw new IOException("engine "+res.statusCode());
        if(raw==null||raw.length==0||raw[0]!='{')return new JSONObject();
        return new JSONObject(new String(raw,UTF_8));
    }
    JSONObject status()throws Exception{return call("GET","status",null);}
    void running(boolean enabled,boolean dns)throws Exception{
        JSONObject mask=new JSONObject().put("WantRunning",enabled).put("WantRunningSet",true);
        if(enabled)mask.put("CorpDNSSet",true).put("CorpDNS",dns);
        call("PATCH","prefs",mask);
    }
    void setDns(boolean enabled)throws Exception{
        JSONObject prefs=call("PATCH","prefs",new JSONObject().put("CorpDNSSet",true).put("CorpDNS",enabled));
        if(!prefs.has("CorpDNS")||prefs.getBoolean("CorpDNS")!=enabled)throw new IOException("dns");
    }
    void login(boolean dns)throws Exception{
        JSONObject mask=new JSONObject();
        for(String name:new String[]{"ControlURL","Hostname","CorpDNS","RouteAll","ShieldsUp"})mask.put(name+"Set",true);
        mask.put("ControlURL",origin).put("Hostname",getDeviceName()).put("CorpDNS",dns).put("RouteAll",false).put("ShieldsUp",true);
        JSONObject prefs=call("PATCH","prefs",mask);
        if(!origin.equals(prefs.optString("ControlURL")))throw new IOException("control");
        prefs.put("WantRunning",true);
        call("POST","start",new JSONObject().put("UpdatePrefs",prefs));
        call("POST","login-interactive",null);
    }
    public String getDeviceName(){
        String name=Build.MODEL.toLowerCase(Locale.US).replaceAll("[^a-z0-9]+","-").replaceAll("-+$","");
        if(name.isEmpty())name="phone";
        return "android-"+name.substring(0,Math.min(40,name.length())).replaceAll("-+$","");
    }
    public String getInstallSource(){return "isletlink";}
    public String getOSVersion(){return Build.VERSION.RELEASE;}
    public long getSDKInt(){return Build.VERSION.SDK_INT;}
    public boolean shouldUseGoogleDNSFallback(){return false;}
    public boolean isChromeOS(){return false;}
    public boolean isClientLoggingEnabled(){return false;}
    public void log(String tag,String line){}
    public String getSyspolicyStringValue(String k)throws Exception{if("LoginURL".equals(k))return origin;throw new Exception("no such key");}
    public boolean getSyspolicyBooleanValue(String k)throws Exception{throw new Exception("no such key");}
    public String getSyspolicyStringArrayJSONValue(String k)throws Exception{throw new Exception("no such key");}
    public byte[] getUserCACertsPEM(){return null;}
    public boolean hardwareAttestationKeySupported(){return false;}
    public String hardwareAttestationKeyCreate(){throw new UnsupportedOperationException();}
    public void hardwareAttestationKeyLoad(String id){throw new UnsupportedOperationException();}
    public byte[] hardwareAttestationKeyPublic(String id){throw new UnsupportedOperationException();}
    public void hardwareAttestationKeyRelease(String id){throw new UnsupportedOperationException();}
    public byte[] hardwareAttestationKeySign(String id,byte[] bytes){throw new UnsupportedOperationException();}
}
