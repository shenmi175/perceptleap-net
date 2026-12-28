package link.islet.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.LocaleManager;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Build;
import android.os.LocaleList;
import java.util.Locale;

/** Android 13+ owns the selection. Older phones use a separate display preference. */
final class AppLanguage {
    private static final String[] TAGS = {"", "zh-Hans", "en"};
    private static final String PREFS = "appearance";
    private static final String KEY = "language";

    static String selected(Context context) {
        if (Build.VERSION.SDK_INT >= 33) {
            LocaleList locales = context.getSystemService(LocaleManager.class).getApplicationLocales();
            return locales.isEmpty() ? "" : match(locales.get(0).toLanguageTag());
        }
        return match(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, ""));
    }

    static String match(String requested) {
        String language = Locale.forLanguageTag(requested).getLanguage();
        for (String tag : TAGS) {
            if (!tag.isEmpty() && Locale.forLanguageTag(tag).getLanguage().equals(language)) return tag;
        }
        return "";
    }

    static Context localized(Context base) {
        if (Build.VERSION.SDK_INT >= 33) return base;
        String tag = selected(base);
        if (tag.isEmpty()) return base;
        Configuration config = new Configuration(base.getResources().getConfiguration());
        config.setLocales(LocaleList.forLanguageTags(tag));
        return base.createConfigurationContext(config);
    }

    static int index(Context context) {
        String selected = selected(context);
        for (int i = 1; i < TAGS.length; i++) if (selected.equals(TAGS[i])) return i;
        return 0;
    }

    static String[] choices(Context context) {
        return new String[]{context.getString(R.string.language_system),
                context.getString(R.string.language_zh), context.getString(R.string.language_en)};
    }

    static void choose(Activity activity) {
        int current = index(activity);
        new AlertDialog.Builder(activity).setTitle(R.string.language)
                .setSingleChoiceItems(choices(activity), current, (dialog, index) -> {
                    dialog.dismiss();
                    if (current == index) return;
                    String tag = TAGS[index];
                    if (Build.VERSION.SDK_INT >= 33) {
                        activity.getSystemService(LocaleManager.class)
                                .setApplicationLocales(LocaleList.forLanguageTags(tag));
                    } else {
                        activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                                .edit().putString(KEY, tag).apply();
                        Tunnel tunnel = Tunnel.active;
                        if (tunnel != null) tunnel.refreshLanguage();
                        activity.recreate();
                    }
                }).setNegativeButton(R.string.cancel, null).show();
    }
}
