package android.print;

import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import java.io.File;

public class PdfPrintHelper {
    public interface Callback {
        void onSuccess(File file);
        void onError(String message);
    }

    public static void printToPdf(final PrintDocumentAdapter adapter, final PrintAttributes attributes, final File destFile, final Callback callback) {
        try {
            final ParcelFileDescriptor pfd = ParcelFileDescriptor.open(
                destFile,
                ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_TRUNCATE
            );
            final CancellationSignal signal = new CancellationSignal();

            adapter.onLayout(null, attributes, signal, new PrintDocumentAdapter.LayoutResultCallback() {
                @Override
                public void onLayoutFinished(PrintDocumentInfo info, boolean changed) {
                    adapter.onWrite(new PageRange[]{PageRange.ALL_PAGES}, pfd, signal, new PrintDocumentAdapter.WriteResultCallback() {
                        @Override
                        public void onWriteFinished(PageRange[] pages) {
                            try {
                                pfd.close();
                            } catch (Exception ignored) {}
                            if (callback != null) {
                                callback.onSuccess(destFile);
                            }
                        }

                        @Override
                        public void onWriteFailed(CharSequence error) {
                            try {
                                pfd.close();
                            } catch (Exception ignored) {}
                            if (callback != null) {
                                callback.onError(error != null ? error.toString() : "PDF Write Failed");
                            }
                        }
                    });
                }

                @Override
                public void onLayoutFailed(CharSequence error) {
                    try {
                        pfd.close();
                    } catch (Exception ignored) {}
                    if (callback != null) {
                        callback.onError(error != null ? error.toString() : "PDF Layout Failed");
                    }
                }
            }, null);
        } catch (Exception e) {
            if (callback != null) {
                callback.onError(e.getMessage());
            }
        }
    }
}
