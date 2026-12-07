import { byId, live, sum } from '../engine';
import { useData } from '../state/store';
import { useUI } from '../state/ui';
import { useRemoveWithUndo } from '../state/undo';
import { Empty, Sheet } from '../ui/components';
import { Icon } from '../ui/icons';
import { money, rangeText, weekdayDate } from '../ui/format';

/** Everything logged as spent in one week, to check or delete. */
export function WeekSpendingSheet({ start, end }: { start: string; end: string }) {
  const data = useData();
  const ui = useUI();
  const removeWithUndo = useRemoveWithUndo();
  const list = live(data.spending)
    .filter((s) => s.date >= start && s.date <= end)
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <Sheet
      title={`Spending · ${rangeText(start, end)}`}
      onClose={ui.close}
      footer={
        <button
          className="btn primary"
          onClick={() => {
            ui.close();
            ui.go('add');
          }}
        >
          Log spending
        </button>
      }
    >
      {list.length ? (
        <>
          <div className="row" style={{ marginBottom: 6 }}>
            <span className="muted">{list.length} logged</span>
            <b className="num">{money(sum(list.map((s) => s.amount)))}</b>
          </div>
          <ul className="list">
            {list.map((s) => (
              <li key={s.id}>
                <div className="grow">
                  {s.note || byId(data.categories, s.categoryId ?? '')?.name || 'Spending'}
                  <div className="sub">
                    {byId(data.categories, s.categoryId ?? '')?.name ?? 'No budget'} · {weekdayDate(s.date)}
                    {s.by && ` · ${s.by}`}
                  </div>
                </div>
                <span className="num">{money(s.amount)}</span>
                <button className="icon-btn" aria-label={`Delete ${s.note || 'this purchase'}`} onClick={() => removeWithUndo('spending', s.id, s.note || 'purchase')}>
                  <Icon name="trash" size={18} />
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <Empty>Nothing logged this week yet. Until you log more than the plan, the week counts the plan.</Empty>
      )}
    </Sheet>
  );
}
