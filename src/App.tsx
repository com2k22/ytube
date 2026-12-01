import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from '@/components/navigation/Layout';
import { HomePage } from '@/pages/HomePage';
import { PlaylistDetailPage } from '@/pages/PlaylistDetailPage';
import { ChannelPage } from '@/pages/ChannelPage';
import { ChannelPlaylistPage } from '@/pages/ChannelPlaylistPage';
import { PlayerPage } from '@/pages/PlayerPage';
import { MobileDiscoverPage } from '@/pages/mobile/MobileDiscoverPage';
import { MobileDownloadsPage } from '@/pages/mobile/MobileDownloadsPage';

// Khu vực Bố mẹ (thêm nội dung, quản lý giờ, báo cáo tuần, thiết bị...) — bé KHÔNG BAO GIỜ
// mở tới, nên tách thành phần tải RIÊNG, chỉ tải khi bố mẹ thật sự vào (React.lazy). Trước
// đây gộp chung vào gói code chính nên MỌI lần mở app (kể cả TV đang phát hoạt hình cho bé)
// đều phải tải + đọc cả phần này dù không dùng. Lỡ tải hỏng (vd vừa deploy bản mới, file cũ
// không còn) thì AppErrorBoundary (main.tsx) tự tải lại trang — không kẹt màn hình trắng.
const ParentDashboardPage = lazy(() =>
  import('@/pages/ParentDashboardPage').then((m) => ({ default: m.ParentDashboardPage }))
);
const MobileParentTimePage = lazy(() =>
  import('@/pages/mobile/MobileParentTimePage').then((m) => ({ default: m.MobileParentTimePage }))
);
const MobileParentContentPage = lazy(() =>
  import('@/pages/mobile/MobileParentContentPage').then((m) => ({ default: m.MobileParentContentPage }))
);
const MobileParentKidsPage = lazy(() =>
  import('@/pages/mobile/MobileParentKidsPage').then((m) => ({ default: m.MobileParentKidsPage }))
);
const MobileParentAccountPage = lazy(() =>
  import('@/pages/mobile/MobileParentAccountPage').then((m) => ({ default: m.MobileParentAccountPage }))
);

/** Khung chờ trong lúc tải phần Khu vực Bố mẹ (thường chỉ chưa tới nửa giây). */
function ParentRoute({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<p style={{ opacity: 0.6, padding: 24 }}>Đang mở Khu vực Bố mẹ...</p>}>{children}</Suspense>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/playlist/:sourceId" element={<PlaylistDetailPage />} />
        <Route path="/channel/:sourceId" element={<ChannelPage />} />
        <Route path="/channel/:sourceId/playlist/:playlistId" element={<ChannelPlaylistPage />} />
        <Route path="/player" element={<PlayerPage />} />
        {/* 2 tab còn lại của thanh menu điện thoại (MobileBottomNav) — chỉ điện thoại thật
            mới có đường dẫn tới đây (TV/iPad/máy tính không đổi gì). */}
        <Route path="/discover" element={<MobileDiscoverPage />} />
        <Route path="/downloads" element={<MobileDownloadsPage />} />
        <Route path="/parent" element={<ParentRoute><ParentDashboardPage /></ParentRoute>} />
        {/* 4 trang con của Khu vực Bố mẹ trên điện thoại — mỗi mục giờ là 1 trang riêng
            thay vì khối gập/mở, xem MobileParentDashboard.tsx. Vẫn nằm trong "/parent/*"
            nên được bảo vệ bởi đăng nhập Google y hệt /parent (Layout.tsx so khớp theo tiền
            tố đường link, không cần khai báo gì thêm). Mỗi trang tự kiểm tra lại: không
            phải điện thoại thật thì tự quay về /parent, phòng trường hợp gõ thẳng URL trên
            máy tính/TV/iPad (những nơi này vẫn dùng đúng 1 trang /parent như cũ). */}
        <Route path="/parent/time" element={<ParentRoute><MobileParentTimePage /></ParentRoute>} />
        <Route path="/parent/content" element={<ParentRoute><MobileParentContentPage /></ParentRoute>} />
        <Route path="/parent/kids" element={<ParentRoute><MobileParentKidsPage /></ParentRoute>} />
        <Route path="/parent/account" element={<ParentRoute><MobileParentAccountPage /></ParentRoute>} />
        {/* Phòng hờ thêm 1 lớp an toàn: nếu vì lý do gì đó path không khớp route nào
            ở trên (vd URL lạ, dấu "/" thừa...), thay vì im lặng không hiện gì (màn
            hình trắng không dấu vết), điều hướng thẳng về trang chủ. */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
