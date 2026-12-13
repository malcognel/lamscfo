import { ArrowLeftRight, Banknote, Briefcase, Coffee, Gift, HandCoins, Home, Plane, ShoppingBasket, Store, Tag, Utensils, Car, Palette, Users, Wifi, Dumbbell, PawPrint, Heart } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { TxType } from '../types/finance';

const BY_NAME: Record<string, LucideIcon> = {
  Cafe: Coffee, 'Ăn uống': Utensils, 'Ăn ngoài': Utensils, 'Giao đồ ăn': Utensils, 'Đi chợ': ShoppingBasket, 'Nhà ở': Home, 'Điện nước': Home,
  'Di chuyển': Car, Lương: Banknote, 'Bán hàng': Store, 'Quà tặng': Gift, 'Tụ tập': Users, 'Đồ nghề sở thích': Palette, 'Du lịch': Plane,
  Internet: Wifi, Gym: Dumbbell, 'Thú cưng': PawPrint, 'Gửi gia đình': Heart, 'Hoàn tiền': HandCoins,
};
export function CatIcon({ category, type, size = 20 }: { category: string; type?: TxType; size?: number }) {
  const I = type === 'TRANSFER' ? ArrowLeftRight : type === 'ADVANCE' ? HandCoins : BY_NAME[category] ?? (type === 'INCOME' ? Briefcase : Tag);
  return <I size={size} strokeWidth={1.75} aria-hidden="true" />;
}
