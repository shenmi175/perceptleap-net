package link.islet.app;

public final class JoinTest {
    public static void main(String[] args) throws Exception {
        assert Updater.newer("0.9.0","0.26.0");
        assert !Updater.newer("0.26.0","0.25.0");
        assert !Updater.newer("0.26.0","0.26.0");
        String fp="ab".repeat(32);
        String link="isletlink://pair/net.test.org/123456789/"+fp+"#23ABCDEF";
        Join full=new Join(link,"",true);
        assert full.pin.equals(fp)&&full.number.equals("123456789")&&full.code.equals("23ABCDEF");
        Join manual=new Join("123456789@NET.test.org","23ab-cdef",true);
        assert manual.origin.equals(full.origin)&&manual.code.equals(full.code)&&manual.pin.isEmpty();
        assert !new Join("https://net.test.org/","",false).pairing();
        for(String value:new String[]{link+"X","123456789@bad.org/other","123456789@127.0.0.1",link.replace("ab","zz"),"bad@net.test.org"}){
            try{new Join(value,"23ABCDEF",true);throw new AssertionError("accepted invalid link");}
            catch(IllegalArgumentException expected){}
        }
    }
}
