# Preserve annotations, signatures, and inner classes for WebView JS bridges & Firebase
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod

# Keep all @JavascriptInterface methods across all bridge classes
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class com.meritaiyari.app.MainActivity$WebAppInterface {
    @android.webkit.JavascriptInterface <methods>;
}

# Keep app entry points, services, providers, and native bridges
-keep class com.meritaiyari.app.MainActivity { *; }
-keep class com.meritaiyari.app.MainActivity$* { *; }
-keep class com.meritaiyari.app.NativeFirebaseBridge { *; }
-keep class com.meritaiyari.app.NativeFirebaseBridge$* { *; }
-keep class com.meritaiyari.app.AudioPlaybackService { *; }
-keep class com.meritaiyari.app.AudioPlaybackService$* { *; }
-keep class com.meritaiyari.app.GenericFileProvider { *; }
-keep class android.print.PdfPrintHelper { *; }
-keep class android.print.PdfPrintHelper$Callback { *; }

