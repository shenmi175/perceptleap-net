package link.islet.app;

public final class JoinTest {
    public static void main(String[] args) throws Exception {
        assert AppLanguage.match("en-GB").equals("en");
        assert AppLanguage.match("zh-CN").equals("zh-Hans");
        assert AppLanguage.match("").isEmpty();
        assert AppLanguage.match("xx").isEmpty();
        assert ConnectionPlan.start(false,true,false,false,true,false);
        assert !ConnectionPlan.start(false,true,false,false,false,false);
        assert !ConnectionPlan.start(false,false,true,false,false,true);
        assert ConnectionPlan.start(false,true,false,false,false,true);
        assert ConnectionPlan.start(false,false,false,true,false,false);
        assert ConnectionPlan.start(true,false,false,false,true,false);
        assert ConnectionPlan.retry(true,false,false,"Running");
        assert !ConnectionPlan.retry(true,true,false,"Running");
        assert !ConnectionPlan.retry(true,false,false,"NeedsLogin");
        assert !ConnectionPlan.retry(true,false,true,"Running");
        assert ConnectionPlan.seconds(1)==2&&ConnectionPlan.seconds(200)==60;
        assert Updater.newer("0.9.0","0.26.0");
        assert !Updater.newer("0.26.0","0.25.0");
        assert !Updater.newer("0.26.0","0.26.0");
        String fp="ab".repeat(32);
        String link="isletlink://pair/net.test.org/123456789/"+fp+"#23ABCDEF";
        assert new Join(link.replace("#23ABCDEF","#012345"),"",true).code.equals("012345");
        assert new Join("123456789@net.test.org","012 345",true).code.equals("012345");
        Join group=new Join("net.test.org/abcd-efgh-2345","",true);
        assert group.number.equals("000000000")&&group.code.equals("ABCDEFGH2345")&&group.host.equals("net.test.org");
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
