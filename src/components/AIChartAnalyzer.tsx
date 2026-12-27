/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import { Sparkles, Upload, Camera, Image as ImageIcon, X, RefreshCw, AlertTriangle, ShieldCheck, CheckCircle2, TrendingUp, TrendingDown } from 'lucide-react';
import { nativeApiFetch } from '../utils/nativeExchangeGateway';

interface AIChartAnalyzerProps {
  lang: 'ar' | 'en';
}

export default function AIChartAnalyzer({ lang }: AIChartAnalyzerProps) {
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string>('image/jpeg');
  const [promptInput, setPromptInput] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [analysisResult, setAnalysisResult] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    processFile(file);
  };

  const processFile = (file: File) => {
    const hasImageExt = /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i.test(file.name || '');
    const isImageType = Boolean(file.type && file.type.startsWith('image/'));
    if (!isImageType && file.type !== '' && !hasImageExt) {
      setErrorMsg(lang === 'ar' ? 'يرجى اختيار ملف صورة صحيح (PNG, JPG, WEBP)' : 'Please select a valid image file');
      return;
    }
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      const resultStr = reader.result as string;
      const img = new Image();
      img.onload = () => {
        try {
          // Normalize dimension to max 1280px for fast mobile/APK upload while preserving sharp candlestick & price detail
          const maxDim = 1280;
          let width = img.width;
          let height = img.height;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, width, height);
            const compressed = canvas.toDataURL('image/jpeg', 0.82);
            const commaIdx = compressed.indexOf(',');
            setImageBase64(commaIdx !== -1 ? compressed.slice(commaIdx + 1) : compressed);
            setMimeType('image/jpeg');
            return;
          }
        } catch {
          // fallback to raw image
        }
        const commaIdx = resultStr.indexOf(',');
        setImageBase64(commaIdx !== -1 ? resultStr.slice(commaIdx + 1) : resultStr);
        setMimeType(isImageType ? file.type : 'image/jpeg');
      };
      img.onerror = () => {
        const commaIdx = resultStr.indexOf(',');
        setImageBase64(commaIdx !== -1 ? resultStr.slice(commaIdx + 1) : resultStr);
        setMimeType(isImageType ? file.type : 'image/jpeg');
      };
      img.src = resultStr;
    };
    reader.onerror = () => {
      setErrorMsg(lang === 'ar' ? 'تعذر قراءة ملف الصورة' : 'Failed to read image file');
    };
    reader.readAsDataURL(file);
  };

  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image') !== -1) {
        const file = items[i].getAsFile();
        if (file) {
          processFile(file);
          e.preventDefault();
          break;
        }
      }
    }
  }, []);

  const handleAnalyze = async () => {
    if (!imageBase64 || loading) return;
    setLoading(true);
    setAnalysisResult(null);
    setErrorMsg(null);

    try {
      const response = await nativeApiFetch('/api/gemini/chart-analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64,
          mimeType,
          prompt: promptInput.trim() || undefined,
          lang,
        }),
      });

      const raw = await response.text().catch(() => '');
      let data: any = {};
      try {
        data = raw ? JSON.parse(raw) : {};
      } catch {
        data = { error: raw ? raw.slice(0, 160) : 'Invalid JSON response' };
      }

      if (!response.ok) {
        throw new Error(data.error || 'Server error during chart analysis');
      }

      setAnalysisResult(data.reply || (lang === 'ar' ? 'لم يتم استلام رد من النموذج.' : 'No response returned from model.'));
    } catch (err: any) {
      setErrorMsg(err?.message || (lang === 'ar' ? 'حدث خطأ أثناء تحليل الشارت' : 'Error analyzing chart'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-lg max-w-5xl mx-auto flex flex-col space-y-6" id="ai-chart-analyzer-root" dir={lang === 'ar' ? 'rtl' : 'ltr'} onPaste={handlePaste}>
      
      {/* Header */}
      <div className="border-b border-slate-800 pb-4 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-indigo-400 animate-pulse" />
            <span>{lang === 'ar' ? 'تحليل الشارتات بالذكاء الاصطناعي (AI Chart Vision)' : 'AI Chart Vision & Candlestick Analysis'}</span>
            <span className="text-[9px] bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 px-2.5 py-0.5 rounded-full font-mono font-black">
              {lang === 'ar' ? 'قراءة الشموع ودعم/مقاومة ⚡' : 'Candles & S/R Vision ⚡'}
            </span>
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            {lang === 'ar' 
              ? 'قم برفع أو لصق لقطة شاشة (Screenshot) لأي شارت تداول للحصول على توقع صريح لاتجاه السعر (صعودي أو هبوطي)، وقراءة الشموع اليابانية، ومستويات الدعم والمقاومة.'
              : 'Upload or paste a screenshot of any trading chart to get an explicit Bullish/Bearish price direction forecast, Japanese candlestick reading, and support/resistance levels.'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        
        {/* Left Column: Upload / Image preview */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4 flex flex-col space-y-4">
            <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <ImageIcon className="w-4 h-4 text-indigo-400" />
              <span>{lang === 'ar' ? 'صورة الشارت المطلوبة' : 'Chart Image Source'}</span>
            </span>

            {imageBase64 ? (
              <div className="relative rounded-xl overflow-hidden border border-indigo-500/40 bg-slate-900 group">
                <img
                  src={`data:${mimeType};base64,${imageBase64}`}
                  alt="Chart Screenshot"
                  className="w-full h-[220px] object-cover"
                />
                <div className="absolute top-2 right-2 flex items-center gap-1.5">
                  <label
                    htmlFor="ai-chart-file-input"
                    className="px-2.5 h-7 rounded-full bg-slate-900/85 hover:bg-slate-800 border border-slate-700 text-slate-200 text-[10px] font-bold flex items-center justify-center shadow-lg transition cursor-pointer"
                  >
                    {lang === 'ar' ? 'تغيير' : 'Change'}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setImageBase64(null);
                      setAnalysisResult(null);
                    }}
                    className="w-7 h-7 rounded-full bg-rose-600/90 hover:bg-rose-600 text-white flex items-center justify-center shadow-lg transition cursor-pointer"
                    title={lang === 'ar' ? 'إزالة الصورة' : 'Remove image'}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ) : (
              <label
                htmlFor="ai-chart-file-input"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file) processFile(file);
                }}
                className="border-2 border-dashed border-slate-700 hover:border-indigo-500 rounded-xl p-6 text-center cursor-pointer bg-slate-900/40 hover:bg-slate-900/80 transition flex flex-col items-center justify-center space-y-2.5 min-h-[190px]"
              >
                <div className="w-12 h-12 rounded-2xl bg-indigo-950/80 border border-indigo-500/30 flex items-center justify-center text-indigo-400 shadow-inner">
                  <Upload className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-xs font-bold text-slate-200 block">
                    {lang === 'ar' ? 'اضغط لرفع لقطة شاشة أو اسحبها هنا' : 'Click to upload screenshot or drag & drop'}
                  </span>
                  <span className="text-[10px] text-slate-400 block mt-1">
                    {lang === 'ar' ? 'أو اضغط Ctrl+V لصق سكرين شوت من الحافظة مباشرة' : 'Or press Ctrl+V to paste screenshot directly'}
                  </span>
                </div>
              </label>
            )}

            <input
              id="ai-chart-file-input"
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={handleFileChange}
            />

            {/* Optional question input */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-slate-300 block">
                {lang === 'ar' ? 'سؤال أو تركيز إضافي (اختياري):' : 'Additional Focus / Question (Optional):'}
              </label>
              <input
                type="text"
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder={lang === 'ar' ? 'مثال: هل هذا نموذج قاع مزدوج؟ هل نشتري الآن؟' : 'e.g. Is this a double bottom? Should we buy now?'}
                className="w-full bg-slate-900 border border-slate-700 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={handleAnalyze}
              disabled={!imageBase64 || loading}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-40 shadow-lg shadow-indigo-600/20"
            >
              <Sparkles className={`w-4 h-4 text-yellow-300 ${loading ? 'animate-spin' : ''}`} />
              <span>
                {loading
                  ? (lang === 'ar' ? 'جاري تحليل الشارت بالذكاء الاصطناعي...' : 'Analyzing chart with Gemini AI...')
                  : (lang === 'ar' ? 'تحليل الشارت والشموع الآن ⚡' : 'Analyze Chart & Candles Now ⚡')}
              </span>
            </button>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-900 text-rose-300 text-[11px] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: AI Analysis Report */}
        <div className="lg:col-span-7 bg-slate-950/80 border border-slate-800 rounded-2xl p-5 min-h-[380px] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between border-b border-slate-850 pb-3 mb-4">
              <h4 className="text-xs font-bold text-slate-100 flex items-center gap-2 uppercase tracking-wider">
                <ShieldCheck className="w-4.5 h-4.5 text-emerald-400" />
                <span>{lang === 'ar' ? 'تقرير تحليل الشارت الفني (Gemini Vision)' : 'Chart Vision & Technical Report'}</span>
              </h4>
              {analysisResult && (
                <span className="text-[9px] font-mono px-2 py-0.5 rounded bg-emerald-950/60 text-emerald-400 border border-emerald-900/50 font-bold">
                  {lang === 'ar' ? '✓ تحليل مكتمل' : '✓ Analysis Complete'}
                </span>
              )}
            </div>

            {loading ? (
              <div className="py-20 text-center space-y-3">
                <div className="w-8 h-8 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin mx-auto" />
                <p className="text-xs text-slate-400 font-mono animate-pulse">
                  {lang === 'ar' ? 'جاري قراءة الشموع اليابانية وتحديد مستويات الدعم والمقاومة...' : 'Reading Japanese candlesticks & computing support/resistance...'}
                </p>
              </div>
            ) : analysisResult ? (
              <div className="markdown-body prose prose-invert max-w-none text-xs text-slate-200 space-y-3 leading-relaxed max-h-[460px] overflow-y-auto pr-1">
                <ReactMarkdown>{analysisResult}</ReactMarkdown>
              </div>
            ) : (
              <div className="py-24 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-500 mx-auto">
                  <Camera className="w-6 h-6" />
                </div>
                <p className="text-xs text-slate-400">
                  {lang === 'ar'
                    ? 'قم برفع لقطة شاشة للشارت من منصتك المفضلة، واضغط على زر التحليل للحصول على قراءة الشموع ومستويات الدعم والمقاومة فوراً.'
                    : 'Upload a chart screenshot and click analyze to instantly extract Japanese candlestick patterns, support/resistance, and trade plans.'}
                </p>
              </div>
            )}
          </div>

          <div className="border-t border-slate-850 pt-3 mt-4 text-[10px] text-slate-500 flex items-center justify-between">
            <span>{lang === 'ar' ? 'مدعوم بواسطة Google Gemini Vision' : 'Powered by Google Gemini Vision'}</span>
            <span className="font-mono text-indigo-400">Al-Moharif Pro Terminal</span>
          </div>
        </div>

      </div>

    </div>
  );
}
