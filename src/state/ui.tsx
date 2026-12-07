import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

export type Route = 'home' | 'outgoing' | 'subs' | 'add' | 'debt' | 'settings';

/** Optional state handed to a screen when navigating, e.g. a budget to show on Spending. */
export interface RouteParams {
  categoryId?: string;
  /** Add: what to add (a bill, a subscription…). */
  addKind?: 'spend' | 'bill' | 'subscription' | 'debt' | 'other' | 'in';
}

interface UI {
  route: Route;
  params: RouteParams;
  go: (r: Route, params?: RouteParams) => void;
  /** Show a sheet. The element receives nothing; sheets call ui.close() themselves. */
  open: (sheet: ReactNode) => void;
  close: () => void;
  /** A short message; with an action (e.g. Undo) it stays a little longer and shows a button. */
  toast: (msg: string, action?: ToastAction) => void;
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

const UICtx = createContext<UI | null>(null);

export function useUI(): UI {
  const ui = useContext(UICtx);
  if (!ui) throw new Error('useUI outside UIProvider');
  return ui;
}

/** Pages that were renamed or folded together; old links still land on the right page. */
const OLD_ROUTES: Record<string, Route> = { plan: 'home', money: 'home', bills: 'outgoing', spending: 'add', progress: 'debt', debts: 'debt', goals: 'debt', tracker: 'debt' };

function initialRoute(): Route {
  const h = location.hash.slice(1);
  return (['home', 'outgoing', 'subs', 'add', 'debt', 'settings'] as const).find((r) => r === h) ?? OLD_ROUTES[h] ?? 'home';
}

export function UIProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(initialRoute);
  const [params, setParams] = useState<RouteParams>({});
  const [sheet, setSheet] = useState<ReactNode>(null);
  const [toastMsg, setToast] = useState<{ msg: string; action?: ToastAction } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const go = useCallback((r: Route, p: RouteParams = {}) => {
    setRoute(r);
    setParams(p);
    history.replaceState(null, '', `#${r}`);
    window.scrollTo({ top: 0 });
  }, []);
  const close = useCallback(() => setSheet(null), []);
  const toast = useCallback((msg: string, action?: ToastAction) => {
    setToast({ msg, action });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), action ? 6000 : 2200);
  }, []);
  const ui = useMemo(() => ({ route, params, go, open: setSheet, close, toast }), [route, params, go, close, toast]);

  return (
    <UICtx.Provider value={ui}>
      {children}
      {sheet}
      {toastMsg && (
        <div className="toast" role="status">
          {toastMsg.msg}
          {toastMsg.action && (
            <button
              className="toast-action"
              onClick={() => {
                toastMsg.action!.onClick();
                setToast(null);
              }}
            >
              {toastMsg.action.label}
            </button>
          )}
        </div>
      )}
    </UICtx.Provider>
  );
}
