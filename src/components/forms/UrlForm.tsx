import React from 'react';
import { useLanguage } from '../../i18n';
import { UrlData } from '../../types/qr';
import { Link2, X, ClipboardPaste } from 'lucide-react';

interface UrlFormProps {
  data: UrlData;
  onChange: (data: UrlData) => void;
}

export const UrlForm: React.FC<UrlFormProps> = ({ data, onChange }) => {
  const { tx } = useLanguage();
  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) onChange({ url: text.trim() });
    } catch {}
  };

  return (
    <div className="space-y-2">
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label
            htmlFor="url-input"
            className="text-sm font-semibold text-slate-800"
          >
            {tx('URL đích', 'Destination Web URL')}
          </label>
          <button
            type="button"
            onClick={handlePaste}
            className="inline-flex items-center gap-1 min-h-9 px-2 text-sm font-medium text-blue-700 hover:text-blue-800 transition-colors cursor-pointer"
            title={tx('Dán từ bộ nhớ tạm', 'Paste from clipboard')}
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            <span>{tx('Dán', 'Paste')}</span>
          </button>
        </div>

        <div className="relative flex items-center">
          <Link2 className="w-4 h-4 text-neutral-400 absolute left-3 pointer-events-none" />
          <input
            id="url-input"
            type="url"
            value={data.url}
            onChange={(e) => onChange({ url: e.target.value })}
            placeholder="https://yourwebsite.com/menu"
            className="w-full min-h-12 pl-9 pr-10 bg-white text-slate-900 border border-slate-300 rounded-xl text-base placeholder:text-neutral-400 focus:outline-hidden focus:border-blue-700 focus:ring-1 focus:ring-blue-700 transition-all font-mono"
          />
          {data.url && (
            <button
              type="button"
              onClick={() => onChange({ url: '' })}
              className="absolute right-1.5 grid h-9 w-9 place-items-center text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer"
              aria-label={tx('Xóa URL', 'Clear URL')}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="mt-1.5 flex items-center justify-between">
          <p className="text-xs text-neutral-500">
            {tx('Hỗ trợ link website, tên miền hoặc ứng dụng.', 'Supports website, domain or app links.')}
          </p>
        </div>
      </div>

      <details className="pt-1">
        <summary className="min-h-8 flex items-center text-xs font-semibold text-blue-700 cursor-pointer">{tx('Ví dụ nhanh', 'Quick examples')} <span aria-hidden="true" className="ml-1">⌄</span></summary>
        <div className="flex flex-wrap gap-1.5">
          {['https://menu.restaurant.vn', 'https://github.com', 'https://vietqr.vn'].map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => onChange({ url: sample })}
              className="min-h-8 text-xs font-medium text-slate-700 hover:text-blue-800 bg-slate-50 hover:bg-blue-50 border border-slate-200 px-2 py-1.5 rounded-lg transition-colors cursor-pointer"
            >
              {sample.replace(/^https:\/\//, '')}
            </button>
          ))}
        </div>
      </details>
    </div>
  );
};

