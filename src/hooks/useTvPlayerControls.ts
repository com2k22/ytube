import { useCallback, useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';

/** Cầu nối tới trình phát thật (YouTube hoặc thẻ video thường) — mỗi trình phát tự cắm vào. */
export interface PlayerAdapter {
  getCurrentTime: () => number;
  getDuration: () => number;
  /** final = true khi người dùng đã thả phím (lúc đó mới thật sự tải lại video tại mốc mới). */
  seekTo: (seconds: number, final: boolean) => void;
  isPaused: () => boolean;
  play: () => void;
  pause: () => void;
}

/**
 * MobilePlayerAdapter — PlayerAdapter + `setPlaybackRate`, dùng cho trình phát nổi trên điện
 * thoại (MobilePlayerHost — tốc độ phát 1x/1.25x/1.5x cho phần nghe truyện). TV/desktop
 * KHÔNG cần tốc độ phát nên vẫn dùng PlayerAdapter thường; cả 2 trình phát
 * (SafeYouTubePlayer/DirectVideoPlayer) đưa ra adapter này qua prop `onAdapterReady` — không
 * tạo trình phát thứ 2, chỉ "lộ" thêm 1 khả năng có sẵn của trình phát thật (YT.Player /
 * thẻ <video>).
 */
export interface MobilePlayerAdapter extends PlayerAdapter {
  setPlaybackRate: (rate: number) => void;
}

export interface PanelAction {
  key: string;
  label: string;
  /** Icon (lucide-react) đứng trước chữ — cùng bộ icon/kiểu nét với các icon ở Trang chủ
      (section-title), thay cho icon emoji trước đây. */
  icon: LucideIcon;
  disabled?: boolean;
  /** true = bấm xong vẫn giữ bảng điều khiển mở (vd nút bật/tắt phụ đề, để thấy chữ đổi). */
  keepOpen?: boolean;
  onSelect: () => void;
}

/** Số video/hàng trong danh sách playlist dạng LƯỚI ở giai đoạn 2 (xem PlayerPlaylistDrawer). */
const GRID_COLS = 3;

interface Options {
  /** Thẻ bọc trình phát — dùng để biết khi nào trình phát đang "cầm lái" bàn phím. */
  wrapRef: React.RefObject<HTMLElement>;
  adapter: PlayerAdapter;
  actions: PanelAction[];
  enabled?: boolean;
  /** Số video trong danh sách "bấm Xuống để xem" (0/undefined = tắt tính năng, phím Xuống
      nhường lại cho trang như trước — vd khi không có playlist). */
  playlistCount?: number;
  /** Bấm OK chọn 1 video trong danh sách đó (chỉ số trong mảng đã truyền cho playlistCount). */
  onSelectPlaylistItem?: (index: number) => void;
}

/** Chờ bao lâu thì coi là ĐANG GIỮ phím (dưới mức này là bấm nhả = tua 1 nấc TAP_SEEK_SECONDS). */
const HOLD_MS = 450;
/** Nhịp tua khi đang giữ phím. */
const SEEK_TICK_MS = 220;
/** Bấm nhả Trái/Phải 1 lần = tua lùi/tới bấy nhiêu giây (giống app YouTube trên TV). */
const TAP_SEEK_SECONDS = 10;
/** Bấm nhả liên tiếp nhiều lần → cộng dồn; ngừng bấm bấy lâu mới thật sự tua tới (đỡ tải lại
    video nhiều lần khi bé bấm dồn dập 5-6 cái). */
const TAP_COMMIT_MS = 650;
/** Tua xong, thanh thời gian còn hiện thêm bấy lâu rồi tự ẩn. */
const SEEK_HIDE_MS = 1600;

/** Trạng thái thanh tua (SeekOverlay): đang tua tới giây `target` của video dài `duration` giây.
    `committed` = đã chốt (video đang tải tại mốc mới) — chỉ còn hiện thêm chút rồi ẩn. */
export interface SeekState {
  target: number;
  duration: number;
  committed: boolean;
}
/** Icon Play/Pause to giữa màn hình hiện bao lâu rồi tự ẩn (mili giây). */
const CENTER_ICON_MS = 700;

/**
 * useTvPlayerControls — bộ điều khiển trình phát bằng ĐIỀU KHIỂN TV, giống app YouTube
 * Kids trên TV.
 *
 * Quy ước phím (chỉ có tác dụng khi ô chọn đang nằm ở khung video, hoặc đang xem toàn
 * màn hình — lúc khác thì nhường phím lại cho việc di chuyển trong trang):
 *   • OK             → tạm dừng video + hiện GIAI ĐOẠN 1 của danh sách playlist (xem dưới);
 *                       bấm OK lần nữa (lúc đang ở giai đoạn 1) → phát tiếp, ẩn danh sách.
 *   • Lên             → mở bảng điều khiển (chuyển video, phụ đề, cài đặt...)
 *   • Xuống           → mở/đi sâu thêm danh sách playlist, qua ĐÚNG 2 GIAI ĐOẠN:
 *                         1) "lấp ló" — hiện hờ 3 video đầu, chỉ để BÁO có danh sách bên
 *                            dưới, chưa chọn được ô nào.
 *                         2) bấm Xuống thêm 1 lần nữa → hiện ĐẦY ĐỦ, dạng LƯỚI 3 video/hàng,
 *                            di chuyển chọn bằng Lên/Xuống/Trái/Phải, bấm OK để xem video đó.
 *                       Không có playlist → nhường phím Xuống cho trang như trước.
 *   • Trái/Phải BẤM  → tua lùi / tới 10 giây (bấm dồn nhiều cái thì cộng dồn) — v1.3.0.
 *   • Trái/Phải GIỮ  → tua liên tục, giữ càng lâu tua càng nhanh; thả phím mới thật sự tải
 *                       video tại mốc mới. Cả 2 cách đều hiện THANH TUA kiểu app YouTube trên TV
 *                       (thanh thời gian + ảnh xem trước + mốc giờ — xem SeekOverlay.tsx).
 *                       Chỉ khi KHÔNG đang ở giai đoạn 2 — lúc đó Trái/Phải dò ngang trong lưới.
 *
 * Muốn chuyển video thì qua nút "⏮/⏭" trong bảng điều khiển (Lên) hoặc chọn thẳng trong lưới
 * playlist (Xuống x2).
 *
 * Vì sao nghe phím ở "pha bắt" (capture): bộ điều hướng chung của app (useTvNavigation)
 * cũng nghe phím trên cùng 1 chỗ và được gắn TRƯỚC. Nghe ở pha bắt giúp trình phát được
 * quyền xử lý trước, rồi chặn luôn không cho sự kiện lan xuống — nếu không, bấm mũi tên
 * vừa tua video vừa làm ô chọn chạy lung tung ngoài trang.
 */
export function useTvPlayerControls({
  wrapRef,
  adapter,
  actions,
  enabled = true,
  playlistCount = 0,
  onSelectPlaylistItem,
}: Options) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelIndex, setPanelIndex] = useState(0);
  /** 0 = đóng hẳn. 1 = "lấp ló" (giai đoạn 1, chỉ báo có danh sách, chưa chọn ô nào).
      2 = lưới đầy đủ (giai đoạn 2, chọn được từng video bằng Lên/Xuống/Trái/Phải). */
  const [playlistStage, setPlaylistStage] = useState<0 | 1 | 2>(0);
  const [playlistIndex, setPlaylistIndex] = useState(0);
  /** Thanh tua kiểu YouTube TV (thanh thời gian + ảnh xem trước + mốc giờ) — null = ẩn. */
  const [seek, setSeek] = useState<SeekState | null>(null);
  /** Lúc bấm OK tạm dừng: hiện thanh thời gian ở vị trí đang dừng (giống YouTube TV) — null = ẩn. */
  const [pauseInfo, setPauseInfo] = useState<{ current: number; duration: number } | null>(null);
  /** Lượt bấm nhả đang chờ chốt (xem TAP_COMMIT_MS) + hẹn giờ ẩn thanh tua. */
  const tapRef = useRef<{ target: number; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const seekHideTimerRef = useRef<ReturnType<typeof setTimeout>>();
  /** Icon ▶/⏸ to giữa màn hình, chớp lên rồi tự ẩn mỗi khi tạm dừng/phát tiếp bằng OK —
      xem CENTER_ICON_MS. null = không hiện. */
  const [centerIcon, setCenterIcon] = useState<'play' | 'pause' | null>(null);
  const centerIconTimerRef = useRef<ReturnType<typeof setTimeout>>();

  const flashCenterIcon = useCallback((icon: 'play' | 'pause') => {
    clearTimeout(centerIconTimerRef.current);
    setCenterIcon(icon);
    centerIconTimerRef.current = setTimeout(() => setCenterIcon(null), CENTER_ICON_MS);
  }, []);

  const holdRef = useRef<{
    key: string;
    dir: 1 | -1;
    timer: ReturnType<typeof setTimeout> | null;
    interval: ReturnType<typeof setInterval> | null;
    seeking: boolean;
    target: number;
    ticks: number;
  } | null>(null);

  // Giữ bản mới nhất của các thứ hay đổi, để bộ nghe phím (chỉ gắn 1 lần) luôn dùng đúng.
  const stateRef = useRef({
    adapter,
    actions,
    panelOpen,
    panelIndex,
    playlistStage,
    playlistIndex,
    playlistCount,
    onSelectPlaylistItem,
  });
  stateRef.current = {
    adapter,
    actions,
    panelOpen,
    panelIndex,
    playlistStage,
    playlistIndex,
    playlistCount,
    onSelectPlaylistItem,
  };

  const clearHold = useCallback(() => {
    const h = holdRef.current;
    if (!h) return;
    if (h.timer) clearTimeout(h.timer);
    if (h.interval) clearInterval(h.interval);
    holdRef.current = null;
  }, []);

  useEffect(() => {
    if (!enabled) return;

    /** Trình phát có đang "cầm lái" bàn phím không. */
    const inCharge = () => {
      const el = wrapRef.current;
      if (!el) return false;
      if (document.fullscreenElement === el) return true;
      return document.activeElement === el || el.contains(document.activeElement);
    };

    const take = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const clampTo = (seconds: number, duration: number) => Math.max(0, Math.min(duration > 0 ? duration - 1 : Infinity, seconds));

    /** Chốt mốc đã tua tới: lúc này mới thật sự bảo trình phát tải video tại mốc đó (1 lần duy
        nhất), rồi để thanh tua hiện thêm chút cho bé thấy đã tới đâu, sau đó tự ẩn. */
    const commitSeek = (target: number) => {
      const { adapter: ad } = stateRef.current;
      ad.seekTo(target, true);
      const duration = ad.getDuration();
      setSeek({ target, duration, committed: true });
      clearTimeout(seekHideTimerRef.current);
      seekHideTimerRef.current = setTimeout(() => setSeek(null), SEEK_HIDE_MS);
    };

    /** Mốc đang tua dở (bé vừa bấm nhả mấy cái chưa chốt) — tua tiếp phải tính từ đây, không
        phải từ vị trí đang phát. */
    const pendingBase = (ad: PlayerAdapter) => tapRef.current?.target ?? ad.getCurrentTime();

    const onKeyDown = (e: KeyboardEvent) => {
      if (!inCharge()) return;
      const {
        adapter: ad,
        actions: acts,
        panelOpen: open,
        panelIndex: idx,
        playlistStage: stage,
        playlistIndex: plIdx,
        playlistCount: plCount,
        onSelectPlaylistItem: selectPlaylistItem,
      } = stateRef.current;

      // --- Khi BẢNG ĐIỀU KHIỂN đang mở: phím chỉ để đi lại trong bảng ---
      if (open) {
        if (e.key === 'ArrowRight') {
          take(e);
          setPanelIndex((i) => Math.min(i + 1, acts.length - 1));
        } else if (e.key === 'ArrowLeft') {
          take(e);
          setPanelIndex((i) => Math.max(i - 1, 0));
        } else if (e.key === 'Enter') {
          take(e);
          const action = acts[idx];
          if (action && !action.disabled) {
            action.onSelect();
            // Bấm xong thì đóng bảng lại để xem tiếp cho thoáng — trừ nút cần thấy chữ đổi.
            if (!action.keepOpen) setPanelOpen(false);
          }
        } else if (e.key === 'ArrowUp' || e.key === 'Escape') {
          take(e);
          setPanelOpen(false);
        } else if (e.key === 'ArrowDown') {
          // Đang mở bảng điều khiển mà bấm Xuống nữa → chuyển thẳng sang giai đoạn 1 của
          // danh sách playlist (giống YouTube Kids: Lên/Xuống là 2 khu khác nhau).
          take(e);
          setPanelOpen(false);
          if (plCount > 0) setPlaylistStage(1);
        }
        return;
      }

      // --- Khi danh sách playlist đang mở, GIAI ĐOẠN 1 ("lấp ló" — chưa chọn được ô nào) ---
      if (stage === 1) {
        if (e.key === 'ArrowDown') {
          take(e);
          setPlaylistIndex(0);
          setPlaylistStage(2); // đi sâu thêm 1 nấc → hiện đầy đủ dạng lưới.
        } else if (e.key === 'ArrowUp' || e.key === 'Escape') {
          take(e);
          setPlaylistStage(0);
        } else if (e.key === 'Enter') {
          // Đang tạm dừng (chính là lý do giai đoạn 1 mở ra) → OK lần nữa = phát tiếp, ẩn
          // danh sách — xem chú thích ở nhánh "Enter" bên dưới, cùng 1 quy tắc.
          take(e);
          ad.play();
          flashCenterIcon('play');
          setPauseInfo(null);
          setPlaylistStage(0);
        }
        return;
      }

      // --- Khi danh sách playlist đang mở, GIAI ĐOẠN 2 (lưới đầy đủ, 3 video/hàng) ---
      if (stage === 2) {
        if (e.key === 'ArrowRight') {
          take(e);
          // Hết hàng thì tự động rơi xuống ô đầu hàng dưới (giống lưới video ở các trang
          // khác, xem useTvNavigation.ts) — không dừng khựng, không thoát ra ngoài lưới.
          if (plIdx + 1 < plCount) setPlaylistIndex(plIdx + 1);
        } else if (e.key === 'ArrowLeft') {
          if (plIdx === 0) {
            // Đúng ô ĐẦU TIÊN của lưới (góc trên-trái) — giống hệt Task 3 ở pha "cơ bản"
            // bên dưới: KHÔNG toàn màn hình thật sự thì nhường phím này cho
            // useTvNavigation.ts mở menu bên trái (giống Trang chủ). Đang toàn màn hình thì
            // vẫn chặn lại như cũ — menu lúc đó bị video che kín, có mở cũng không thấy gì.
            if (document.fullscreenElement === wrapRef.current) take(e);
          } else {
            take(e);
            // Đối xứng: đang ở đầu 1 hàng (không phải hàng đầu) thì lùi lên cuối hàng trên.
            setPlaylistIndex(plIdx - 1);
          }
        } else if (e.key === 'ArrowDown') {
          take(e);
          // Hàng cuối có thể thiếu ô (vd 7 video/3 cột → hàng cuối chỉ có 1 ô) — cộng thẳng
          // GRID_COLS như trước sẽ tính sai là "hết lưới" khi đang đứng ở cột 2/3 của hàng
          // áp chót, bỏ qua mất hàng cuối. Sửa: tính xem còn hàng nào phía dưới không (dựa
          // số hàng thật), còn thì đi xuống và ghim về ô cuối cùng nếu hàng đó ngắn hơn.
          const rows = Math.ceil(plCount / GRID_COLS);
          const curRow = Math.floor(plIdx / GRID_COLS);
          if (curRow + 1 < rows) {
            const col = plIdx % GRID_COLS;
            setPlaylistIndex(Math.min((curRow + 1) * GRID_COLS + col, plCount - 1));
          }
        } else if (e.key === 'ArrowUp') {
          take(e);
          if (plIdx - GRID_COLS >= 0) setPlaylistIndex(plIdx - GRID_COLS);
          else setPlaylistStage(1); // đã ở hàng đầu lưới → lùi về giai đoạn 1 "lấp ló".
        } else if (e.key === 'Enter') {
          take(e);
          selectPlaylistItem?.(plIdx);
          setPlaylistStage(0);
        } else if (e.key === 'Escape') {
          take(e);
          setPlaylistStage(0);
        }
        return;
      }

      // --- Khi cả bảng điều khiển lẫn danh sách playlist đều đóng ---
      switch (e.key) {
        case 'Enter':
          take(e);
          // Giống YouTube Kids trên TV: bấm OK khi đang phát → TẠM DỪNG, đồng thời hiện
          // luôn giai đoạn 1 của danh sách playlist (bé dừng lại thường là để xem có gì
          // khác không). Bấm OK lần nữa (xử lý ở nhánh "stage === 1" phía trên) mới phát
          // tiếp và ẩn danh sách đi.
          if (ad.isPaused()) {
            ad.play();
            flashCenterIcon('play');
            setPauseInfo(null);
          } else {
            ad.pause();
            flashCenterIcon('pause');
            setPauseInfo({ current: ad.getCurrentTime(), duration: ad.getDuration() });
            if (plCount > 0) setPlaylistStage(1);
          }
          break;

        case 'ArrowUp':
          take(e);
          setPanelIndex(0);
          setPanelOpen(true);
          break;

        case 'ArrowDown':
          if (plCount > 0) {
            take(e);
            setPlaylistStage(1);
          }
          // Không có playlist (vd video đơn lẻ) → cố ý KHÔNG chặn: nhường phím để ô chọn đi
          // xuống nội dung bên dưới trang, như trước.
          break;

        case 'ArrowRight':
        case 'ArrowLeft': {
          // Chỉ tua khi đang XEM TOÀN MÀN HÌNH thật sự. Trước đây take(e) vô điều kiện ở đây
          // luôn chặn đứng phím Trái/Phải — kể cả lúc KHÔNG toàn màn hình (khung video vẫn
          // "cầm lái" bàn phím theo mặc định, xem inCharge() ở trên) — nên phím Trái không
          // bao giờ lọt được xuống useTvNavigation.ts để mở menu trái ở góc trên-trái, khác
          // hẳn hành vi ở Trang chủ. Không toàn màn hình → không tua, để phím rơi xuống cho
          // useTvNavigation xử lý y như mọi trang khác (Trái = mở menu nếu đang ở góc trên-trái).
          if (document.fullscreenElement !== wrapRef.current) break;
          take(e);
          if (holdRef.current?.key === e.key) return; // đang giữ rồi, bỏ qua sự kiện lặp
          clearHold();
          const dir: 1 | -1 = e.key === 'ArrowRight' ? 1 : -1;
          const hold = {
            key: e.key,
            dir,
            timer: null as ReturnType<typeof setTimeout> | null,
            interval: null as ReturnType<typeof setInterval> | null,
            seeking: false,
            target: 0,
            ticks: 0,
          };
          hold.timer = setTimeout(() => {
            // Giữ đủ lâu → chuyển sang chế độ TUA LIÊN TỤC. Trong lúc giữ CHỈ dịch mốc trên thanh
            // tua + ảnh xem trước (giống YouTube TV) — KHÔNG bắt trình phát tải lại video ở mỗi
            // nhịp như trước (vừa giật vừa tốn mạng); thả phím mới tải đúng 1 lần tại mốc cuối.
            hold.seeking = true;
            hold.target = pendingBase(ad);
            if (tapRef.current?.timer) clearTimeout(tapRef.current.timer);
            tapRef.current = null;
            clearTimeout(seekHideTimerRef.current);
            setPauseInfo(null);
            hold.interval = setInterval(() => {
              hold.ticks += 1;
              const duration = ad.getDuration();
              // Giữ càng lâu, mỗi nhịp tua càng xa: 5 → 15 → 30 giây (video dài thì tính theo %
              // độ dài để không phải giữ quá lâu: 0.5% → 1% → 2% mỗi nhịp).
              const fixed = hold.ticks > 12 ? 30 : hold.ticks > 5 ? 15 : 5;
              const pct = hold.ticks > 12 ? 0.02 : hold.ticks > 5 ? 0.01 : 0.005;
              const step = Math.max(fixed, duration > 0 ? duration * pct : 0);
              hold.target = clampTo(hold.target + dir * step, duration);
              setSeek({ target: hold.target, duration, committed: false });
            }, SEEK_TICK_MS);
          }, HOLD_MS);
          holdRef.current = hold;
          break;
        }
        default:
          break;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const h = holdRef.current;
      if (!h || h.key !== e.key) return;
      const { adapter: ad } = stateRef.current;
      const wasSeeking = h.seeking;
      const target = h.target;
      clearHold();

      if (wasSeeking) {
        // Thả phím → chốt mốc đã tua tới (lúc này mới thật sự tải video tại mốc đó).
        commitSeek(target);
        return;
      }
      // Bấm nhả nhanh (chưa đủ lâu để thành "giữ") → tua đúng 1 nấc 10 giây, giống YouTube TV.
      // Bấm dồn nhiều cái thì cộng dồn, ngừng bấm một chút mới chốt (xem TAP_COMMIT_MS).
      const dir = h.dir;
      const duration = ad.getDuration();
      const next = clampTo(pendingBase(ad) + dir * TAP_SEEK_SECONDS, duration);
      if (tapRef.current?.timer) clearTimeout(tapRef.current.timer);
      clearTimeout(seekHideTimerRef.current);
      setPauseInfo(null);
      setSeek({ target: next, duration, committed: false });
      const pending: { target: number; timer: ReturnType<typeof setTimeout> | null } = { target: next, timer: null };
      pending.timer = setTimeout(() => {
        if (tapRef.current === pending) tapRef.current = null;
        commitSeek(pending.target);
      }, TAP_COMMIT_MS);
      tapRef.current = pending;
    };

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('keyup', onKeyUp, true);
      clearHold();
    };
  }, [enabled, wrapRef, clearHold, flashCenterIcon]);

  // Dọn sạch khi rời trang / đổi video.
  useEffect(
    () => () => {
      clearHold();
      clearTimeout(centerIconTimerRef.current);
      clearTimeout(seekHideTimerRef.current);
      if (tapRef.current?.timer) clearTimeout(tapRef.current.timer);
      tapRef.current = null;
    },
    [clearHold]
  );

  return {
    panelOpen,
    setPanelOpen,
    panelIndex,
    setPanelIndex,
    seek,
    pauseInfo,
    playlistStage,
    setPlaylistStage,
    playlistIndex,
    setPlaylistIndex,
    centerIcon,
  };
}
