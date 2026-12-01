// PHẢI đứng ĐẦU TIÊN — bổ sung hàm còn thiếu cho trình duyệt TV đời cũ (xem polyfills.ts).
import '@/lib/polyfills';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import App from './App';
import { ProfileProvider } from '@/context/ProfileContext';
import { TimeGateProvider } from '@/context/TimeGateContext';
import { AppErrorBoundary } from '@/components/common/AppErrorBoundary';
import { ThemeProvider } from '@/context/ThemeContext';
import { ToastProvider } from '@/components/common/Toast';
import './index.css';
import { installGlobalErrorReporting } from '@/lib/errorReporter';

// Ghi lại lỗi code "không ai bắt" để bố mẹ thấy ở mục "Sự cố gần đây" (xem errorReporter.ts).
installGlobalErrorReporting();

// QUAN TRỌNG — vì sao chọn Router theo giao thức (file:// hay http(s)://):
// BrowserRouter định tuyến dựa vào window.location.pathname THẬT của trình duyệt.
// Trên Vercel (https://...) điều đó đúng — pathname luôn bắt đầu bằng "/".
// Nhưng khi đóng gói cho TV LG webOS, app mở trực tiếp qua "file:///media/...
// /index.html" — lúc đó pathname chính là đường dẫn file thật trên đĩa, không route
// nào khai báo (path="/", "/playlist/:sourceId"...) khớp với nó cả. react-router
// (v6) khi không khớp route nào thì âm thầm render null — KHÔNG throw, KHÔNG log gì
// — toàn bộ <App/> biến mất, chỉ còn lại các phần tử của Provider bên ngoài (đây
// chính xác là nguyên nhân màn hình trắng trên TV, xác nhận qua console thật của
// máy: #root chỉ còn "<div class=toast></div>" của ToastProvider, App render null).
// HashRouter thì định tuyến qua phần "#/..." của URL — không phụ thuộc pathname thật
// của file, nên chạy đúng dù mở từ đâu. Chỉ dùng HashRouter khi thật sự đang chạy
// qua file:// (đóng gói TV) — bản Vercel (https://) vẫn giữ nguyên BrowserRouter như
// cũ, để URL trên web vẫn gọn đẹp (không có dấu "#"), không đổi hành vi bản web.
const Router = window.location.protocol === 'file:' ? HashRouter : BrowserRouter;


/**
 * Bật "chế độ TV" — bộ giao diện phóng to (chữ to, thẻ video to, vùng chọn rõ) để ngồi
 * xem từ 3-4m vẫn đọc được. Chỉ cần gắn thuộc tính data-tv lên thẻ <html>, phần còn lại
 * do CSS lo (xem khối "CHẾ ĐỘ TV" ở cuối src/styles/theme.css).
 *
 * Nhận biết theo 2 cách, cách 1 là chính:
 *  1. Link có kèm "?tv=1" — trang chuyển hướng đóng gói trong app TV luôn gắn dấu này
 *     (xem webos-meta/loader.template.html). Chắc chắn 100%, không phải đoán.
 *  2. Dự phòng: đọc thông tin trình duyệt, nếu là TV LG (webOS) thì cũng bật.
 * Nhờ đó bản mở trên điện thoại/máy tính vẫn giữ nguyên giao diện thường như cũ.
 */
function isTvScreen(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get('tv') === '1') return true;
  } catch {
    // Một số trình duyệt rất cũ không có URLSearchParams — bỏ qua, dùng cách 2 bên dưới.
  }
  return /web0s|webos|smarttv|webappmanager/i.test(navigator.userAgent);
}

if (isTvScreen()) {
  document.documentElement.setAttribute('data-tv', '1');
}

/*
  Đăng ký phần chạy ngầm (service worker — public/sw.js). Từ v1.3.0 đăng ký trên MỌI thiết bị,
  kể cả TV: ngoài thông báo đẩy (điện thoại), nó còn LƯU SẴN GIAO DIỆN APP — lần mở sau không
  phải tải lại code, Wi-Fi chập chờn vẫn mở được app (xem chú thích đầu file sw.js: mạng bình
  thường thì luôn là bản mới nhất, không có chuyện deploy rồi vẫn thấy bản cũ).
  Bỏ qua khi chạy bằng file:// (bản đóng gói cũ cho TV) — trình duyệt không cho.
*/
if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.error('[Ytube] Không đăng ký được service worker:', err);
    });
  });
}

// AppErrorBoundary bọc NGOÀI CÙNG — lưới an toàn: lỗi giao diện ở bất kỳ đâu (kể cả trong các
// Provider) thì hiện màn hình "Có trục trặc nhỏ" rồi tự mở lại app, thay vì đen màn hình hẳn.
// TimeGateProvider (quản lý giờ xem, dùng chung cả app) nằm TRONG ProfileProvider vì cần biết
// danh sách các bé của gia đình để chỉ cộng giờ xem của đúng nhà mình.
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <Router>
        <ProfileProvider>
          <TimeGateProvider>
            <ThemeProvider>
              <ToastProvider>
                <App />
              </ToastProvider>
            </ThemeProvider>
          </TimeGateProvider>
        </ProfileProvider>
      </Router>
    </AppErrorBoundary>
  </React.StrictMode>
);
