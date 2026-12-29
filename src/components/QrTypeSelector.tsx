import React, { useRef } from 'react';
import { QRType } from '../types/qr';
import { useLanguage } from '../i18n';
import {
  Link2,
  FileText,
  User,
  Wifi,
  Mail,
  Phone,
  MessageSquare,
  MapPin,
  CreditCard,
  Calendar,
} from 'lucide-react';

interface QrTypeSelectorProps {
  selectedType: QRType;
  onSelectType: (type: QRType) => void;
}

interface TypeItem {
  id: QRType;
  label: string;
  sublabel: string;
  shortcut: string;
  icon: React.ElementType;
}

const QR_TYPES: TypeItem[] = [
  { id: 'url', label: 'URL', sublabel: 'Link', shortcut: '1', icon: Link2 },
  { id: 'payment', label: 'VietQR', sublabel: 'Napas 247', shortcut: '2', icon: CreditCard },
  { id: 'wifi', label: 'WiFi', sublabel: 'Mạng', shortcut: '3', icon: Wifi },
  { id: 'contact', label: 'Contact', sublabel: 'vCard', shortcut: '4', icon: User },
  { id: 'text', label: 'Text', sublabel: 'Ghi chú', shortcut: '5', icon: FileText },
  { id: 'email', label: 'Email', sublabel: 'Thư', shortcut: '6', icon: Mail },
  { id: 'phone', label: 'Phone', sublabel: 'Gọi', shortcut: '7', icon: Phone },
  { id: 'sms', label: 'SMS', sublabel: 'Tin nhắn', shortcut: '8', icon: MessageSquare },
  { id: 'location', label: 'Location', sublabel: 'Bản đồ', shortcut: '9', icon: MapPin },
  { id: 'event', label: 'Event', sublabel: 'Lịch hẹn', shortcut: '0', icon: Calendar },
];

export const QrTypeSelector: React.FC<QrTypeSelectorProps> = ({
  selectedType,
  onSelectType,
}) => {
  const { language, t } = useLanguage();
  const containerRef = useRef<HTMLDivElement>(null);

  const labels: Record<QRType, { label: string; sublabel: string }> =
    language === 'vi'
      ? {
          url: { label: 'URL', sublabel: 'Liên kết' },
          payment: { label: 'VietQR', sublabel: 'Napas 247' },
          wifi: { label: 'WiFi', sublabel: 'Mạng' },
          contact: { label: 'Liên hệ', sublabel: 'vCard' },
          text: { label: 'Văn bản', sublabel: 'Ghi chú' },
          email: { label: 'Email', sublabel: 'Thư' },
          phone: { label: 'Điện thoại', sublabel: 'Gọi' },
          sms: { label: 'SMS', sublabel: 'Tin nhắn' },
          location: { label: 'Vị trí', sublabel: 'Bản đồ' },
          event: { label: 'Sự kiện', sublabel: 'Lịch hẹn' },
        }
      : Object.fromEntries(QR_TYPES.map((item) => [item.id, { label: item.label, sublabel: item.sublabel }])) as Record<QRType, { label: string; sublabel: string }>;



  return (
    <div className="w-full">
      <div
        ref={containerRef}
        role="tablist"
        aria-label={t('qrTypeSelection')}
        onKeyDown={(event) => {
          const tabs = Array.from(containerRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []);
          const current = QR_TYPES.findIndex((item) => item.id === selectedType);
          const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? QR_TYPES.length - 1 : step ? (current + step + QR_TYPES.length) % QR_TYPES.length : -1;
          if (next < 0) return;
          event.preventDefault(); onSelectType(QR_TYPES[next].id); tabs[next]?.focus();
        }}
        className="grid grid-cols-5 gap-1 p-1 bg-white rounded-2xl border border-slate-200 shadow-sm lg:flex lg:flex-wrap"
      >
        {QR_TYPES.map((t) => {
          const isSelected = selectedType === t.id;
          const Icon = t.icon;

          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={isSelected}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => onSelectType(t.id)}
              className={`group relative min-w-0 min-h-12 flex flex-col lg:flex-row items-center justify-center gap-0.5 lg:gap-1.5 px-0.5 lg:px-3 py-1 text-[11px] lg:text-sm font-semibold rounded-xl transition-colors duration-150 cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-600 ${
                isSelected
                  ? 'bg-blue-50 text-blue-800 ring-1 ring-inset ring-blue-200'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Icon
                className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                  isSelected
                    ? t.id === 'payment'
                      ? 'text-emerald-600'
                      : 'text-blue-700'
                    : 'text-neutral-400 group-hover:text-neutral-600'
                }`}
              />
              <span className="max-w-full text-center leading-tight break-words lg:whitespace-nowrap">{labels[t.id].label}</span>

              {t.id === 'payment' && (
                <span className="hidden lg:inline text-[9px] font-mono font-semibold px-1 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/60">
                  VN
                </span>
              )}

              <span className="hidden lg:inline text-[9px] font-mono text-neutral-400 opacity-0 group-hover:opacity-100 transition-opacity ml-0.5">
                {t.shortcut}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
