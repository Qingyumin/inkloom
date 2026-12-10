using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Windows.Data.Pdf;
using Windows.Foundation;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

namespace Inkloom {
    public static class NativeOcrService {
        private static readonly Regex FullwidthDecimalRegex = new Regex(@"(\d)\s*[．。·・]\s*(\d)", RegexOptions.Compiled);
        private static readonly Regex FullwidthPercentRegex = new Regex(@"(\d)\s*％", RegexOptions.Compiled);

        private static T WaitOp<T>(IAsyncOperation<T> op, int timeoutMs = 20000) {
            using (var ev = new ManualResetEventSlim(false)) {
                op.Completed = (info, status) => ev.Set();
                if (op.Status == AsyncStatus.Started && !ev.Wait(timeoutMs)) {
                    op.Cancel();
                    throw new TimeoutException("Windows.Media.Ocr 异步操作超时。");
                }
            }
            return op.GetResults();
        }

        private static uint WaitStore(DataWriterStoreOperation op, int timeoutMs = 15000) {
            using (var ev = new ManualResetEventSlim(false)) {
                op.Completed = (info, status) => ev.Set();
                if (op.Status == AsyncStatus.Started && !ev.Wait(timeoutMs)) {
                    op.Cancel();
                    throw new TimeoutException("图像内存流写入超时。");
                }
            }
            return op.GetResults();
        }

        private static void WaitAction(IAsyncAction action, int timeoutMs = 20000) {
            using (var ev = new ManualResetEventSlim(false)) {
                action.Completed = (info, status) => ev.Set();
                if (action.Status == AsyncStatus.Started && !ev.Wait(timeoutMs)) {
                    action.Cancel();
                    throw new TimeoutException("PDF 页面光栅化渲染超时。");
                }
            }
            action.GetResults();
        }

        private static OcrEngine ResolveEngine() {
            try {
                var langs = OcrEngine.AvailableRecognizerLanguages;
                if (langs != null && langs.Count > 0) {
                    var zhHans = langs.FirstOrDefault(l => l.LanguageTag.StartsWith("zh-Hans", StringComparison.OrdinalIgnoreCase) || l.LanguageTag.StartsWith("zh-CN", StringComparison.OrdinalIgnoreCase));
                    if (zhHans != null) {
                        var zhEngine = OcrEngine.TryCreateFromLanguage(zhHans);
                        if (zhEngine != null) return zhEngine;
                    }
                }
                var profileEngine = OcrEngine.TryCreateFromUserProfileLanguages();
                if (profileEngine != null) return profileEngine;
                if (langs != null && langs.Count > 0) return OcrEngine.TryCreateFromLanguage(langs[0]);
            } catch { }
            return null;
        }

        public static object GetStatus() {
            try {
                var langs = OcrEngine.AvailableRecognizerLanguages;
                var tags = langs != null ? langs.Select(l => l.LanguageTag).ToArray() : new string[0];
                var engine = ResolveEngine();
                bool supported = engine != null;
                string activeLang = supported ? engine.RecognizerLanguage.LanguageTag : "";
                return new {
                    supported = supported,
                    engine = supported ? ("Windows.Media.Ocr (" + activeLang + ")") : "unavailable",
                    activeLanguage = activeLang,
                    languages = tags
                };
            } catch (Exception ex) {
                return new {
                    supported = false,
                    engine = "unavailable",
                    activeLanguage = "",
                    languages = new string[0],
                    error = ex.Message
                };
            }
        }

        private static bool IsAsciiWordChar(char c) {
            return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
        }

        private static string NormalizeCellText(List<OcrWord> words) {
            if (words == null || words.Count == 0) return "";
            var sb = new StringBuilder();
            for (int i = 0; i < words.Count; i++) {
                string token = (words[i].Text ?? "").Trim();
                if (token.Length == 0) continue;
                if (sb.Length > 0) {
                    char prev = sb[sb.Length - 1];
                    char next = token[0];
                    if (IsAsciiWordChar(prev) && IsAsciiWordChar(next)) sb.Append(' ');
                }
                sb.Append(token);
            }
            string text = sb.ToString();
            text = FullwidthDecimalRegex.Replace(text, "$1.$2");
            text = FullwidthPercentRegex.Replace(text, "$1%");
            return text.Trim();
        }

        private static void CollectBoxesFromOcrResult(OcrResult ocrResult, int pageNumber, double coordinateDivisor, List<object> targetBoxes) {
            if (ocrResult == null || ocrResult.Lines == null) return;
            double div = coordinateDivisor > 0.01 ? coordinateDivisor : 1.0;

            foreach (var line in ocrResult.Lines) {
                var words = line.Words;
                if (words == null || words.Count == 0) continue;

                double avgH = words.Average(w => Math.Max(4.0, w.BoundingRect.Height));
                double colSplitGap = Math.Max(avgH * 1.55, 32.0 * div);

                var currentCell = new List<OcrWord> { words[0] };
                for (int i = 1; i < words.Count; i++) {
                    var prev = words[i - 1].BoundingRect;
                    var curr = words[i].BoundingRect;
                    double gap = curr.X - (prev.X + prev.Width);
                    if (gap > colSplitGap) {
                        EmitCellBox(currentCell, pageNumber, div, targetBoxes);
                        currentCell = new List<OcrWord>();
                    }
                    currentCell.Add(words[i]);
                }
                EmitCellBox(currentCell, pageNumber, div, targetBoxes);
            }
        }

        private static void EmitCellBox(List<OcrWord> cellWords, int pageNumber, double div, List<object> targetBoxes) {
            string text = NormalizeCellText(cellWords);
            if (String.IsNullOrWhiteSpace(text)) return;
            double minX = cellWords.Min(w => w.BoundingRect.X);
            double minY = cellWords.Min(w => w.BoundingRect.Y);
            double maxR = cellWords.Max(w => w.BoundingRect.X + w.BoundingRect.Width);
            double maxB = cellWords.Max(w => w.BoundingRect.Y + w.BoundingRect.Height);

            targetBoxes.Add(new {
                page = pageNumber,
                x = Math.Round(minX / div, 1),
                y = Math.Round(minY / div, 1),
                width = Math.Round(Math.Max(1.0, (maxR - minX) / div), 1),
                height = Math.Round(Math.Max(1.0, (maxB - minY) / div), 1),
                text = text
            });
        }

        private static void RecognizeStreamBitmap(OcrEngine engine, IRandomAccessStream stream, int pageNumber, List<object> boxes) {
            stream.Seek(0);
            var decoder = WaitOp(BitmapDecoder.CreateAsync(stream));
            uint origW = decoder.PixelWidth;
            uint origH = decoder.PixelHeight;
            uint maxDim = OcrEngine.MaxImageDimension;

            double scale = 1.0;
            if (origW > 0 && origH > 0) {
                if (origW < 1100 && origW * 2 <= maxDim && origH * 2 <= maxDim) {
                    scale = 2.0;
                } else if (origW > maxDim || origH > maxDim) {
                    scale = Math.Min((double)maxDim / origW, (double)maxDim / origH) * 0.98;
                }
            }

            var transform = new BitmapTransform();
            if (Math.Abs(scale - 1.0) > 0.01) {
                transform.ScaledWidth = (uint)Math.Max(1, Math.Round(origW * scale));
                transform.ScaledHeight = (uint)Math.Max(1, Math.Round(origH * scale));
                transform.InterpolationMode = BitmapInterpolationMode.Cubic;
            }

            using (var softBmp = WaitOp(decoder.GetSoftwareBitmapAsync(
                BitmapPixelFormat.Bgra8,
                BitmapAlphaMode.Premultiplied,
                transform,
                ExifOrientationMode.RespectExifOrientation,
                ColorManagementMode.DoNotColorManage))) {
                var result = WaitOp(engine.RecognizeAsync(softBmp));
                CollectBoxesFromOcrResult(result, pageNumber, scale, boxes);
            }
        }

        public static object RecognizeFile(string fullPath, int maxPdfPages = 12) {
            if (String.IsNullOrWhiteSpace(fullPath) || !File.Exists(fullPath)) {
                throw new IOException("找不到待识别的原始资料文件。");
            }
            byte[] bytes = File.ReadAllBytes(fullPath);
            return RecognizeBytes(bytes, Path.GetExtension(fullPath), maxPdfPages);
        }

        public static object RecognizeBytes(byte[] bytes, string extension, int maxPdfPages = 12) {
            if (bytes == null || bytes.Length == 0) {
                throw new IOException("待 OCR 识别的图像或文档为空。");
            }
            var engine = ResolveEngine();
            if (engine == null) {
                return new {
                    supported = false,
                    engine = "unavailable",
                    reason = "Windows 系统未安装任何可用的 Windows.Media.Ocr 语言包。",
                    pageCount = 0,
                    boxes = new object[0]
                };
            }

            string ext = (extension ?? "").Trim().ToLowerInvariant();
            var boxes = new List<object>();
            int pagesProcessed = 0;

            using (var ras = new InMemoryRandomAccessStream()) {
                using (var writer = new DataWriter(ras.GetOutputStreamAt(0))) {
                    writer.WriteBytes(bytes);
                    WaitStore(writer.StoreAsync());
                    writer.DetachStream();
                }
                ras.Seek(0);

                if (ext == ".pdf") {
                    var pdf = WaitOp(PdfDocument.LoadFromStreamAsync(ras));
                    int limit = Math.Min((int)pdf.PageCount, Math.Max(1, maxPdfPages));
                    for (int i = 0; i < limit; i++) {
                        using (var page = pdf.GetPage((uint)i))
                        using (var pageStream = new InMemoryRandomAccessStream()) {
                            var renderOpts = new PdfPageRenderOptions {
                                DestinationWidth = (uint)Math.Min(2400, Math.Max(1400, Math.Round(page.Size.Width * 2.0)))
                            };
                            WaitAction(page.RenderToStreamAsync(pageStream, renderOpts));
                            RecognizeStreamBitmap(engine, pageStream, i + 1, boxes);
                            pagesProcessed++;
                        }
                    }
                } else {
                    RecognizeStreamBitmap(engine, ras, 1, boxes);
                    pagesProcessed = 1;
                }
            }

            return new {
                supported = true,
                engine = "Windows.Media.Ocr (" + engine.RecognizerLanguage.LanguageTag + ")",
                language = engine.RecognizerLanguage.LanguageTag,
                pageCount = pagesProcessed,
                boxes = boxes.ToArray()
            };
        }
    }
}
