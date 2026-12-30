import React from 'react';
import { useLanguage } from '../i18n';
import { ArrowRight, CalendarCheck, Package, Boxes, Home, WalletCards, Printer, Wrench } from 'lucide-react';

interface WorkflowHubProps {
  onOpenCheckin: () => void;
  onOpenBulkPrint: () => void;
  onOpenAssets: () => void;
  onOpenInventory: () => void;
  onOpenRooms: () => void;
  onOpenPayment: () => void;
  onOpenEquipmentMaintenance: () => void;
}

const workflows = [
  { id: 'checkin', icon: CalendarCheck, vi: 'Điểm danh / Check-in', en: 'Attendance / Check-in', viDesc: 'Nhập danh sách, quét QR và xuất kết quả.', enDesc: 'Import a list, scan QR codes and export results.', tone: 'bg-blue-50 text-blue-700' },
  { id: 'bulk-print', icon: Printer, vi: 'Tạo QR hàng loạt & In', en: 'Bulk QR & Print', viDesc: 'Từ Excel đến tem hoặc thẻ in hàng loạt.', enDesc: 'From Excel to printable labels or cards.', tone: 'bg-indigo-50 text-indigo-700' },
  { id: 'assets', icon: Package, vi: 'Quản lý tài sản', en: 'Asset inventory', viDesc: 'Tạo tem QR, quét và ghi nhận kiểm kê.', enDesc: 'Create labels, scan and record inventory.', tone: 'bg-emerald-50 text-emerald-700' },
  { id: 'inventory', icon: Boxes, vi: 'Kiểm kê hàng hóa', en: 'Stock count', viDesc: 'Ghi nhận số lượng và đối chiếu kết quả.', enDesc: 'Record quantities and reconcile results.', tone: 'bg-amber-50 text-amber-700' },
  { id: 'rooms', icon: Home, vi: 'Quản lý phòng / căn hộ', en: 'Rooms / Apartments', viDesc: 'Tra cứu phòng và các khoản cần xử lý.', enDesc: 'Look up rooms and outstanding items.', tone: 'bg-violet-50 text-violet-700' },
  { id: 'payment', icon: WalletCards, vi: 'Thu tiền / Thanh toán', en: 'Payment collection', viDesc: 'Tạo mã thanh toán, theo dõi và đối soát.', enDesc: 'Create payment QR codes and reconcile.', tone: 'bg-teal-50 text-teal-700' },
  { id: 'equipment-maintenance', icon: Wrench, vi: 'Bảo trì thiết bị', en: 'Equipment maintenance', viDesc: 'Quét thiết bị và ghi nhận bảo trì.', enDesc: 'Scan equipment and record maintenance.', tone: 'bg-slate-100 text-slate-700' },
] as const;

export const WorkflowHub: React.FC<WorkflowHubProps> = ({ onOpenCheckin, onOpenBulkPrint, onOpenAssets, onOpenInventory, onOpenRooms, onOpenPayment, onOpenEquipmentMaintenance }) => {
  const { tx } = useLanguage();
  const open = {
    checkin: onOpenCheckin,
    'bulk-print': onOpenBulkPrint,
    assets: onOpenAssets,
    inventory: onOpenInventory,
    rooms: onOpenRooms,
    payment: onOpenPayment,
    'equipment-maintenance': onOpenEquipmentMaintenance,
  };
  return (
    <section className="w-full max-w-6xl mx-auto space-y-4 sm:space-y-6">
      <div>
        <h1 className="text-xl sm:text-3xl font-bold tracking-tight text-slate-900">{tx('Quy trình', 'Workflows')}</h1>
        <p className="mt-1 text-sm text-slate-600">{tx('Chọn công việc bạn muốn thực hiện.', 'Choose the task you want to complete.')}</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4">
        {workflows.map(({ id, icon: Icon, vi, en, viDesc, enDesc, tone }) => (
          <button key={id} data-testid={`workflow-${id}`} type="button" onClick={open[id]}
            className="min-w-0 min-h-[92px] rounded-2xl border border-slate-200 bg-white p-3 sm:p-5 text-left shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50/20 focus-visible:ring-2 focus-visible:ring-blue-600 cursor-pointer flex items-center gap-3 sm:flex-col sm:items-start">
            <span className={`grid h-10 w-10 sm:h-12 sm:w-12 shrink-0 place-items-center rounded-xl ${tone}`} aria-hidden="true">
              <Icon className="h-5 w-5 sm:h-6 sm:w-6" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-[15px] leading-tight text-slate-900">{tx(vi, en)}</span>
              <span className="block mt-1 text-sm leading-snug text-slate-600">{tx(viDesc, enDesc)}</span>
              <span className="mt-3 hidden sm:inline-flex items-center gap-1 font-semibold text-sm text-blue-700">{tx('Bắt đầu', 'Start')} <ArrowRight className="w-4 h-4" /></span>
            </span>
            <ArrowRight className="sm:hidden h-5 w-5 shrink-0 text-blue-700" aria-hidden="true" />
          </button>
        ))}
      </div>
    </section>
  );
};
