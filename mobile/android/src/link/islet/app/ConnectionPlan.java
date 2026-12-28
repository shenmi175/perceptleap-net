package link.islet.app;

/** Distinguish a fresh user action from an Android service restart. */
final class ConnectionPlan {
    static boolean start(boolean joining,boolean registered,boolean wanted,boolean pending,boolean user,boolean alwaysOn){
        return joining||pending||registered&&(user||wanted||alwaysOn);
    }
    static boolean retry(boolean registered,boolean joining,boolean ending,String phase){
        return registered&&!joining&&!ending&&!("NeedsLogin".equals(phase)||"NeedsMachineAuth".equals(phase)||"Stopped".equals(phase));
    }
    static int seconds(int failures){
        return Math.min(60,2<<Math.min(5,Math.max(0,failures-1)));
    }
}
