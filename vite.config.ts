import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * "Bắt tay" trước với máy chủ Supabase (preconnect) ngay trong index.html — giống cách đã làm
 * sẵn cho YouTube. Supabase là nơi app hỏi dữ liệu ĐẦU TIÊN khi mở (hồ sơ, whitelist, giờ
 * xem...) và máy chủ đặt ở Nhật, mỗi lần mở kết nối mới mất thêm vài lượt đi-về; làm sẵn song
 * song trong lúc trình duyệt còn đang tải code app thì tới lúc hỏi dữ liệu đường đã thông.
 *
 * Làm bằng plugin (thay vì viết thẳng "%VITE_SUPABASE_URL%" vào index.html) vì: lỡ thiếu biến
 * VITE_SUPABASE_URL (máy chưa có .env, bản preview chưa khai báo...) thì cách viết thẳng làm
 * HỎNG CẢ BƯỚC BUILD (đã thử: Vite báo "URI malformed"). Plugin này thiếu biến thì chỉ lặng lẽ
 * bỏ qua, build vẫn chạy bình thường như trước.
 */
function preconnectSupabase(supabaseUrl: string | undefined): Plugin {
  return {
    name: 'ytube-preconnect-supabase',
    transformIndexHtml() {
      if (!supabaseUrl) return []
      let origin: string
      try {
        origin = new URL(supabaseUrl).origin
      } catch {
        return []
      }
      return [
        { tag: 'link', attrs: { rel: 'preconnect', href: origin, crossorigin: true }, injectTo: 'head' },
        { tag: 'link', attrs: { rel: 'dns-prefetch', href: origin }, injectTo: 'head' },
      ]
    },
  }
}

// Cấu hình Vite cho ứng dụng Ytube (Mina & Cốm)
//
// === Chỉ còn MỘT bản build duy nhất ===
// Trước đây file này từng phải "chế biến" đầu ra riêng cho TV (gộp hết JS/CSS vào 1 file
// HTML, bỏ khai báo module...) vì app trên TV được mở trực tiếp từ ổ đĩa qua "file://".
// Cách đó đã bị bỏ hẳn: app trên TV giờ chạy theo kiểu "hosted" — file .ipk cài lên TV chỉ
// là 1 trang mỏng, tự mở link Vercel (xem scripts/prepare-webos.js). Nghĩa là TV và điện
// thoại/máy tính đều dùng CHUNG đúng 1 bản web bình thường, không còn bản đặc biệt nào nữa.
//
// Nhờ vậy file này quay về đúng cấu hình Vite tiêu chuẩn — ít chỗ hỏng, dễ hiểu, và mọi
// thứ chạy được trên web thì cũng chạy y hệt trên TV.
export default defineConfig(({ mode }) => ({
  // loadEnv đọc cả file .env (máy anh) lẫn biến môi trường khai báo trên Vercel lúc build.
  plugins: [react(), preconnectSupabase(loadEnv(mode, process.cwd(), 'VITE_').VITE_SUPABASE_URL)],
  // base: '/' (ĐƯỜNG DẪN TUYỆT ĐỐI) — trước đây để './' (đường dẫn TƯƠNG ĐỐI) từ thời còn
  // mở qua file://. Giờ app luôn chạy qua https://<tên-miền>/... (xem prepare-webos.js) và
  // có NHIỀU ĐƯỜNG DẪN khác nhau (/, /parent, /player, /channel/...). Với base './', mở
  // THẲNG 1 đường dẫn con (vd bấm thông báo đẩy mở /parent) thì trình duyệt tính SAI chỗ
  // lấy file JS/CSS — tính tương đối theo "/parent/" thay vì gốc trang — ra lỗi 404/màn
  // hình trắng. base: '/' luôn trỏ đúng gốc trang dù đang đứng ở đường dẫn con nào.
  base: '/',
  resolve: {
    alias: {
      // Khai báo "@" trỏ vào thư mục src — PHẢI khớp với "paths" trong tsconfig.json, vì
      // tsconfig chỉ giúp TypeScript kiểm tra kiểu, còn Vite/Rollup (bước build/bundle
      // thật) cần khai báo alias riêng ở đây mới resolve được.
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    // target: 'es2015' — hạ cấp cú pháp JS đời mới (?., ??...) xuống dạng cũ hơn, để trình
    // duyệt trên các đời TV cũ không bị lỗi cú pháp khi đọc code. Không ảnh hưởng gì đến
    // điện thoại/máy tính đời mới.
    target: 'es2015',
  },
}))
