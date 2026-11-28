# Keep WebView JavaScript bridge methods intact
-keepclassmembers class com.meritaiyari.app.MainActivity$WebAppInterface {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.meritaiyari.app.GenericFileProvider { *; }
-keep class android.print.PdfPrintHelper { *; }
-keep class android.print.PdfPrintHelper$Callback { *; }
