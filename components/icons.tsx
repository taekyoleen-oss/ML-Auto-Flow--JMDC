// Heroicons에서 모든 아이콘 import
export {
  CircleStackIcon as DatabaseIcon,
  TableCellsIcon,
  ScaleIcon,
  ChartBarIcon as BarChartIcon,
  ShareIcon,
  CogIcon,
  CheckBadgeIcon,
  CalculatorIcon,
  ChartBarIcon as BellCurveIcon, // BellCurveIcon 대체
  PresentationChartLineIcon as ChartCurveIcon, // ChartCurveIcon 대체
  TagIcon as PriceTagIcon,
  FunnelIcon as FilterIcon,
  DocumentTextIcon,
  UsersIcon,
  BeakerIcon,
  HashtagIcon,
  PresentationChartLineIcon,
  CircleStackIcon,
  ShieldCheckIcon,
  ChartPieIcon,
  FingerPrintIcon,
  XCircleIcon,
  CheckIcon,
  SparklesIcon,
  ChevronUpIcon,
  ChevronDownIcon,
  ArrowDownTrayIcon,
  CheckCircleIcon,
  PlayIcon,
  XMarkIcon,
  CodeBracketIcon,
  ClipboardIcon,
  FolderOpenIcon,
  Bars3Icon,
  LinkIcon,
  RectangleStackIcon,
  ArrowsPointingOutIcon as FontSizeIncreaseIcon, // FontSizeIncreaseIcon 대체
  ArrowsPointingInIcon as FontSizeDecreaseIcon, // FontSizeDecreaseIcon 대체
  InformationCircleIcon,
  CommandLineIcon,
  PlusIcon,
  MinusIcon,
  Squares2X2Icon,
  StarIcon,
  ArrowUturnLeftIcon,
  ArrowUturnRightIcon,
  ArrowsPointingOutIcon,
  SunIcon,
  MoonIcon,
  ArrowPathIcon,
} from "@heroicons/react/24/outline";

/**
 * tkLeen 브랜드 마크 (tkLeen-BRAND-GUIDE.md 정본 지오메트리, viewBox 0 0 200 200).
 * T = Ink(#0A0A0A, 밝은 배경) / Cream(#FAFAF7, 어두운 배경)
 * k = Sky Blue(#4A90C2) — 배경과 무관하게 고정(브랜드 시그니처, 변경 금지)
 */
export const LogoIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    viewBox="0 0 200 200"
    className={className}
    role="img"
    aria-label="tkLeen"
    xmlns="http://www.w3.org/2000/svg"
  >
    {/* T — 배경에 따라 Ink / Cream */}
    <rect x="40" y="40" width="80" height="20" className="fill-[#0A0A0A] dark:fill-[#FAFAF7]" />
    <rect x="60" y="60" width="20" height="40" className="fill-[#0A0A0A] dark:fill-[#FAFAF7]" />
    {/* k — Sky Blue 고정 */}
    <rect x="60" y="100" width="20" height="60" fill="#4A90C2" />
    <rect x="80" y="100" width="20" height="20" fill="#4A90C2" />
    <rect x="100" y="80" width="20" height="20" fill="#4A90C2" />
    <rect x="120" y="60" width="20" height="20" fill="#4A90C2" />
    <rect x="80" y="120" width="20" height="20" fill="#4A90C2" />
    <rect x="100" y="140" width="20" height="20" fill="#4A90C2" />
    <rect x="120" y="160" width="20" height="20" fill="#4A90C2" />
  </svg>
);
