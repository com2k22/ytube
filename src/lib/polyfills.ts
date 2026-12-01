/**
 * Bổ sung vài hàm JavaScript đời mới cho trình duyệt CŨ (đặc biệt trình duyệt trong TV LG đời
 * cũ) — PHẢI được nạp ĐẦU TIÊN (dòng import đầu của main.tsx), trước mọi code khác.
 *
 * Vì sao cần: bước build (vite.config.ts → target 'es2015') chỉ tự đổi CÚ PHÁP mới (?., ??...)
 * về dạng cũ, KHÔNG tự thêm các HÀM mới bị thiếu. Từ v1.2.0, Khu vực Bố mẹ được tải riêng khi
 * cần (xem App.tsx) — đoạn code tải riêng đó của Vite dùng `Promise.allSettled` (chỉ có từ
 * Chrome 76); trình duyệt cũ hơn thiếu hàm này thì mở Khu vực Bố mẹ sẽ lỗi. `Array.flatMap`
 * (từ Chrome 69) thì code của app đã dùng sẵn ở vài chỗ. Bổ sung cả 2 cho chắc — trình duyệt
 * đã có sẵn thì bỏ qua, không đổi gì.
 */

if (typeof Promise.allSettled !== 'function') {
  Object.defineProperty(Promise, 'allSettled', {
    configurable: true,
    writable: true,
    value: function allSettled<T>(items: Iterable<T | PromiseLike<T>>) {
      return Promise.all(
        Array.from(items, (item) =>
          Promise.resolve(item).then(
            (value) => ({ status: 'fulfilled' as const, value }),
            (reason: unknown) => ({ status: 'rejected' as const, reason })
          )
        )
      );
    },
  });
}

if (typeof Array.prototype.flatMap !== 'function') {
  Object.defineProperty(Array.prototype, 'flatMap', {
    configurable: true,
    writable: true,
    value: function flatMap<T, U>(this: T[], callback: (value: T, index: number, array: T[]) => U | U[], thisArg?: unknown) {
      const out: U[] = [];
      for (let i = 0; i < this.length; i += 1) {
        const mapped = callback.call(thisArg, this[i], i, this);
        if (Array.isArray(mapped)) out.push(...mapped);
        else out.push(mapped);
      }
      return out;
    },
  });
}

export {};
