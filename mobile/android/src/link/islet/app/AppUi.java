package link.islet.app;

import android.app.Activity;
import android.content.*;
import android.content.res.*;
import android.graphics.*;
import android.graphics.drawable.*;
import android.os.Build;
import android.text.*;
import android.view.*;
import android.widget.*;

/** Reusable native controls. Rows grow with the user's font scale. */
abstract class AppUi extends Activity {
    static final int MATCH=ViewGroup.LayoutParams.MATCH_PARENT, WRAP=ViewGroup.LayoutParams.WRAP_CONTENT;
    LinearLayout page;
    int bg,panel,ink,muted,line,accent,tint,danger;
    boolean night;
    SharedPreferences options(){return getSharedPreferences("appearance",MODE_PRIVATE);}
    int dp(int size){return Math.round(size*getResources().getDisplayMetrics().density);}
    String tr(int id,Object... args){return args.length==0?getString(id):getString(id,args);}

    @Override protected void attachBaseContext(Context base){
        Context localized=AppLanguage.localized(base);
        int theme=base.getSharedPreferences("appearance",MODE_PRIVATE).getInt("theme",0);
        if(theme==1||theme==2){
            Configuration config=new Configuration(localized.getResources().getConfiguration());
            config.uiMode=(config.uiMode&~Configuration.UI_MODE_NIGHT_MASK)|
                    (theme==2?Configuration.UI_MODE_NIGHT_YES:Configuration.UI_MODE_NIGHT_NO);
            localized=localized.createConfigurationContext(config);
        }
        super.attachBaseContext(localized);
    }
    int color(String light,String dark){return Color.parseColor(night?dark:light);}
    void palette(){
        night=(getResources().getConfiguration().uiMode&Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES;
        bg=color("#F3F6F7","#101415"); panel=color("#FFFFFF","#1B2123"); line=color("#DEE6E8","#303A3D");
        ink=color("#102629","#F0F6F5"); muted=color("#526569","#ADBDC0");
        accent=color("#006D64","#60DFCB"); tint=color("#D9F3ED","#153F3B"); danger=color("#AB342B","#FFA498");
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setDecorFitsSystemWindows(false);
        }
    }
    void systemBars(){
        if(Build.VERSION.SDK_INT>=30){
            WindowInsetsController controller=getWindow().getInsetsController();
            int light=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if(controller!=null)controller.setSystemBarsAppearance(night?0:light,light);
        }
    }
    GradientDrawable shape(int color,int radius,boolean border){
        GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(radius));
        if(border)d.setStroke(dp(1),line);return d;
    }
    private RippleDrawable press(int fill,int radius){
        return new RippleDrawable(ColorStateList.valueOf(night?0x3367DECB:0x2100786F),
                shape(fill,radius,false),shape(Color.WHITE,radius,false));
    }
    void click(View v,View.OnClickListener action){
        v.setBackground(press(Color.TRANSPARENT,12));
        v.setFocusable(true);v.setOnClickListener(action);
    }
    LinearLayout stack(boolean horizontal){
        LinearLayout l=new LinearLayout(this);
        l.setOrientation(horizontal?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        if(horizontal)l.setGravity(Gravity.CENTER_VERTICAL);
        return l;
    }
    void put(LinearLayout parent,View v,int margin){
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(MATCH,WRAP);
        p.topMargin=dp(margin);parent.addView(v,p);
    }
    void flex(LinearLayout row,View v){row.addView(v,new LinearLayout.LayoutParams(0,WRAP,1));}
    void gap(LinearLayout row,int width){row.addView(new View(this),dp(width),1);}
    TextView text(String label,int size,int color,boolean bold){
        TextView v=new TextView(this);
        v.setText(label);v.setTextSize(size);v.setTextColor(color);
        if(bold)v.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        v.setLineSpacing(dp(2),1);v.setBreakStrategy(Layout.BREAK_STRATEGY_SIMPLE);
        v.setHyphenationFrequency(Layout.HYPHENATION_FREQUENCY_NONE);
        return v;
    }
    TextView note(LinearLayout parent,String label,int margin){
        TextView v=text(label,14,muted,false);put(parent,v,margin);return v;
    }
    void section(int label){
        TextView title=text(tr(label),15,ink,true);
        title.setPadding(dp(3),0,dp(3),0);
        if(Build.VERSION.SDK_INT>=28)title.setAccessibilityHeading(true);
        put(page,title,20);
    }
    LinearLayout card(){return card(page,10,16);}
    LinearLayout group(){return card(page,8,4);}
    LinearLayout card(LinearLayout parent,int top,int inset){
        LinearLayout c=stack(false);c.setBackground(shape(panel,18,false));
        c.setPadding(dp(inset),dp(inset),dp(inset),dp(inset));put(parent,c,top);return c;
    }
    void divider(LinearLayout parent,int inset){
        if(parent.getChildCount()==0)return;
        View d=new View(this);d.setBackgroundColor(line);
        LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(MATCH,Math.max(1,dp(1)/2));
        params.setMarginStart(dp(inset));params.setMarginEnd(dp(12));parent.addView(d,params);
    }
    ImageView glyph(int icon,int color){
        ImageView v=new ImageView(this);v.setImageResource(icon);v.setColorFilter(color);
        v.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);return v;
    }
    ImageButton iconButton(int icon,String description,View.OnClickListener action){
        ImageButton b=new ImageButton(this);b.setImageResource(icon);b.setContentDescription(description);
        b.setMinimumWidth(dp(48));b.setMinimumHeight(dp(48));b.setColorFilter(accent);
        click(b,action);b.setPadding(dp(12),dp(12),dp(12),dp(12));
        return b;
    }
    Button button(String label,boolean primary,View.OnClickListener action){
        return button(label,primary,0,action);
    }
    Button button(String label,boolean primary,int icon,View.OnClickListener action){
        Button b=new Button(this);b.setAllCaps(false);b.setText(label);
        b.setMinWidth(0);b.setMinimumWidth(0);b.setMinHeight(dp(50));b.setTextSize(15);
        int foreground=primary?(night?0xff082d29:Color.WHITE):accent;
        b.setTextColor(foreground);b.setBackground(press(primary?accent:tint,13));
        b.setPadding(dp(12),dp(10),dp(12),dp(10));b.setOnClickListener(action);
        if(icon!=0){
            Drawable image=getDrawable(icon).mutate();image.setTint(foreground);
            image.setBounds(0,0,dp(20),dp(20));
            b.setCompoundDrawablesRelative(image,null,null,null);b.setCompoundDrawablePadding(dp(6));
        }
        return b;
    }
    void enable(View view,boolean enabled){view.setEnabled(enabled);view.setAlpha(enabled?1f:0.52f);}
    EditText field(int hint,boolean secret){
        EditText e=new EditText(this);e.setSingleLine(true);e.setHint(hint);e.setTextSize(16);
        e.setTextColor(ink);e.setHintTextColor(muted);e.setSaveEnabled(false);
        e.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS|
                (secret?InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD:InputType.TYPE_TEXT_VARIATION_NORMAL));
        e.setImeOptions(android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING|
                (secret?android.view.inputmethod.EditorInfo.IME_ACTION_DONE:android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH));
        e.setBackground(shape(secret?bg:panel,12,secret));
        e.setPadding(dp(13),dp(11),dp(13),dp(11));e.setMinHeight(dp(50));
        e.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        if(!secret){
            Drawable icon=getDrawable(R.drawable.ic_search).mutate();icon.setTint(muted);icon.setBounds(0,0,dp(21),dp(21));
            e.setCompoundDrawablesRelative(icon,null,null,null);e.setCompoundDrawablePadding(dp(8));
        }
        return e;
    }
    abstract static class Watch implements TextWatcher {
        public void beforeTextChanged(CharSequence s,int start,int count,int after){}
        public void onTextChanged(CharSequence s,int start,int before,int count){}
    }
    LinearLayout cell(LinearLayout parent,int icon,String title,String value,View end,View.OnClickListener action){
        divider(parent,icon==0?12:47);
        LinearLayout row=stack(true);row.setMinimumHeight(dp(58));
        if(action!=null)click(row,action);
        row.setPadding(dp(12),dp(10),dp(10),dp(10));
        if(icon!=0){row.addView(glyph(icon,muted),dp(22),dp(22));gap(row,12);}
        LinearLayout body=stack(false);flex(row,body);
        put(body,text(title,16,ink,true),0);
        if(!value.isEmpty())put(body,text(value,13,muted,false),2);
        if(end!=null){gap(row,6);row.addView(end);}
        else if(action!=null){gap(row,4);row.addView(glyph(R.drawable.ic_chevron_right,muted),dp(22),dp(22));}
        put(parent,row,0);
        return row;
    }
    LinearLayout item(LinearLayout parent,int icon,int title,String value,View.OnClickListener action){
        return cell(parent,icon,tr(title),value,null,action);
    }
    Switch toggle(LinearLayout parent,int icon,int label,String detail,boolean checked,
                  CompoundButton.OnCheckedChangeListener listener){
        Switch sw=new Switch(this);
        sw.setChecked(checked);sw.setOnCheckedChangeListener(listener);
        sw.setText(tr(label));sw.setTextSize(16);sw.setTextColor(ink);
        sw.setSwitchPadding(dp(12));sw.setMinHeight(dp(48));
        sw.setPadding(dp(1),0,dp(2),0);
        divider(parent,47);
        LinearLayout row=stack(true);row.setPadding(dp(12),dp(4),dp(10),dp(detail.isEmpty()?4:12));
        row.addView(glyph(icon,muted),dp(22),dp(22));gap(row,11);
        LinearLayout body=stack(false);flex(row,body);
        put(body,sw,0);
        if(!detail.isEmpty()){
            TextView info=note(body,detail,0);
            info.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            sw.setContentDescription(tr(label)+". "+detail);
        }
        row.setOnClickListener(v->{if(sw.isEnabled())sw.performClick();});
        row.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        put(parent,row,0);return sw;
    }
    void empty(int icon,int title,int message){
        LinearLayout c=card(page,12,22);
        ImageView i=glyph(icon,accent);c.setGravity(Gravity.CENTER_HORIZONTAL);
        c.addView(i,dp(34),dp(34));
        TextView h=text(tr(title),18,ink,true);h.setGravity(Gravity.CENTER);put(c,h,12);
        note(c,tr(message),6).setGravity(Gravity.CENTER);
    }
    void toast(String msg){Toast.makeText(this,msg,Toast.LENGTH_SHORT).show();}
    void copy(String value,String kind){
        getSystemService(android.content.ClipboardManager.class).setPrimaryClip(ClipData.newPlainText(kind,value));
        if(Build.VERSION.SDK_INT<33)toast(tr(R.string.copied,kind));
    }
    void value(LinearLayout parent,int label,String content){
        if(content.isEmpty())return;
        String field=tr(label);
        ImageButton copy=iconButton(R.drawable.ic_content_copy,tr(R.string.copy_field,field),v->copy(content,field));
        LinearLayout row=cell(parent,0,field,content,copy,null);
        row.setOnClickListener(v->copy.performClick());
        row.setFocusable(true);
    }
}
