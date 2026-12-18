import type { BoardPresenceUser } from '../../shared/types.js';

const VISIBLE_LIMIT = 4;

export function PresenceAvatarStack({
  users,
  selfUserId,
}: {
  users: BoardPresenceUser[];
  selfUserId: string | null;
}) {
  const others = users.filter((user) => user.userId !== selfUserId);
  if (others.length === 0) {
    return null;
  }
  const visible = others.slice(0, VISIBLE_LIMIT);
  const overflow = others.length - visible.length;

  return (
    <div
      data-testid="presence-avatar-stack"
      role="group"
      className="relative group/presence inline-flex items-center pl-1"
      aria-label="Teammates on this board"
    >
      {visible.map((user) => {
        const initial = (user.name.trim()[0] ?? '?').toUpperCase();
        return (
          <span
            key={user.userId}
            data-testid={`presence-avatar-${user.userId}`}
            title={`${user.name} · ${user.role}`}
            className="w-6 h-6 -ml-1 first:ml-0 rounded-full text-[10px] font-semibold inline-flex items-center justify-center overflow-hidden"
            style={{
              background: 'var(--oc-accent-soft)',
              color: 'var(--oc-accent)',
              border: '1px solid var(--oc-surface)',
            }}
          >
            {user.avatarUrl ? (
              <img src={user.avatarUrl} alt="" className="w-full h-full object-cover" />
            ) : (
              initial
            )}
          </span>
        );
      })}
      {overflow > 0 && (
        <span
          data-testid="presence-overflow"
          className="w-6 h-6 -ml-1 rounded-full text-[10px] font-semibold inline-flex items-center justify-center"
          style={{
            background: 'var(--oc-surface-2)',
            color: 'var(--oc-text-muted)',
            border: '1px solid var(--oc-border)',
          }}
        >
          +{overflow}
        </span>
      )}

      <div
        className="oc-glass-panel oc-menu-frosted pointer-events-none absolute top-10 left-0 w-56 rounded-2xl p-2.5 z-50 space-y-1.5 border opacity-0 translate-y-1 scale-95 transition-[opacity,transform] duration-200 group-hover/presence:opacity-100 group-hover/presence:translate-y-0 group-hover/presence:scale-100"
        style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text)' }}
      >
        <div className="text-[10.5px] font-semibold" style={{ color: 'var(--oc-text-subtle)' }}>
          {others.length} {others.length === 1 ? 'teammate' : 'teammates'} on board
        </div>
        <div className="space-y-1">
          {others.slice(0, 6).map((user) => (
            <div
              key={user.userId}
              className="flex items-center justify-between gap-2 text-[11.5px]"
            >
              <span className="font-medium truncate">{user.name}</span>
              <span
                className="text-[10.5px] capitalize shrink-0"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                {user.role}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function editingNameForArtboard(
  users: BoardPresenceUser[],
  artboardId: string,
  selfUserId: string | null,
): string | null {
  const editor = users.find(
    (user) => user.userId !== selfUserId && user.editingArtboardId === artboardId,
  );
  return editor?.name ?? null;
}
