import { useEffect, useRef } from "react";

// 휴대폰·브라우저의 '뒤로'가 앱을 벗어나는 대신 열려 있는 팝업을 닫게 한다.
// 팝업이 열릴 때 기록(history) 항목을 하나 쌓고 그 항목에 "열린 팝업 수"를 적어 둔다.
// '뒤로'로 도착한 항목에 적힌 수보다 팝업이 더 많이 열려 있으면 위에서부터 닫는다.
// 화면의 닫기 단추로 닫은 경우에는 쌓아 둔 항목을 직접 되돌려 기록에 남지 않게 한다.

type CloserRef = { current: () => void };

// 열려 있는 팝업의 닫기 함수(연 순서대로, 맨 뒤가 맨 위 팝업)
const openClosers: CloserRef[] = [];
// 화면에서 닫혀 주인이 없어진 기록 항목 수. 같은 순간에 다른 팝업이 열리면 그 팝업이 물려받는다
// (예: 드로어에서 '샘플'을 누르면 드로어가 닫히며 샘플 창이 열린다 — 되돌리기와 쌓기가 겹치지 않게).
let surplus = 0;

const depthOf = (state: unknown): number =>
  (state as { popupDepth?: number } | null)?.popupDepth ?? 0;

const dropSurplus = () => {
  if (surplus === 0) return;
  const n = surplus;
  surplus = 0;
  window.history.go(-n);
};

if (typeof window !== "undefined") {
  // 팝업을 연 채 새로 고침하면 팝업은 사라지고 라벨만 남는다 — 지운다.
  if (depthOf(window.history.state) > 0) window.history.replaceState(null, "");

  window.addEventListener("popstate", (e) => {
    const depth = depthOf(e.state);
    while (openClosers.length > depth) openClosers.pop()!.current();
    // '앞으로'로 주인 없는 항목에 도착한 경우: 라벨을 실제 상태에 맞춘다.
    if (depth > openClosers.length) {
      window.history.replaceState(
        openClosers.length ? { popupDepth: openClosers.length } : null,
        ""
      );
    }
  });
}

export function useBackButtonClose(isOpen: boolean, onClose: () => void) {
  const closer = useRef(onClose);
  closer.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    openClosers.push(closer);
    if (surplus > 0) surplus--;
    else window.history.pushState({ popupDepth: openClosers.length }, "");
    return () => {
      const i = openClosers.lastIndexOf(closer);
      if (i === -1) return; // '뒤로'로 닫혔다 — 기록 항목은 이미 빠졌다
      openClosers.splice(i, 1);
      surplus++;
      setTimeout(dropSurplus, 0);
    };
  }, [isOpen]);
}
