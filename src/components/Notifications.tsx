import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { FiBell, FiCheck, FiX } from 'react-icons/fi';
import { useAuth as useSupabaseAuth } from '../hooks/useAuth';
import { showToast } from './Toaster';
import { registerOverlayHandler } from './overlayStack';
import {
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  refreshNotifications,
  subscribeNotifications,
  type NotificationItem,
} from '../lib/sync';
import { infoPathFor } from '../utils/animePaths';
import {
  episodeAlertPermission,
  requestEpisodeAlertPermission,
} from '../lib/webNotifications';
import './notifications.css';

// Export-compat shims: the badge-critical names live in lib/sync and work
// over the API layer; re-exported here so either import site keeps working.
export {
  fetchNotifications,
  readNotificationReadIds,
  markNotificationRead,
  markAllNotificationsRead,
} from '../lib/sync';

// Notifications drawer, rendered in a portal on document.body.
// Open/close is driven by the Navbar state machine: the bell toggles it,
// Shift+M dispatches global-shortcuts:open-notifications (toggle) alongside
// global-shortcuts:close-sidemenu, and route changes close it.
//
// The drawer renders for everyone. Guests see the same list body with the
// empty state (their store stays empty — the 30s poll only runs on an
// account session), and the header actions show login warning toasts gated
// on the Supabase session. There is no AniList login surface here.
//
// Data flow:
//   - rows come from the lib/sync store fed by the 30s session poll
//   - server `read` column is the authority (the localStorage read-set is
//     retired — no reads/writes here)
//   - clicking an unread row runs markRead → optimistic store flip + PUT
//     /api/v1/notifications/{id}/read, then closes and routes to the
//     title's info page when `anime_id` is present
//   - empty payload → "No notifications yet"
// `useNotifications()` exposes { notifications, unreadCount, markRead,
// refresh }; the bell badge still uses the lib/sync shims and can migrate
// to this hook whenever it is edited next.

interface NotificationsProps {
  isOpen: boolean;
  onClose: () => void;
}

// Reload icon.
const ReloadIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 512 512"
    width="14"
    height="14"
    fill="currentColor"
    aria-hidden="true"
  >
    <path d="M256 388c-72.597 0-132-59.405-132-132 0-72.601 59.403-132 132-132 36.3 0 69.299 15.4 92.406 39.601L278 234h154V80l-51.698 51.702C348.406 99.798 304.406 80 256 80c-96.797 0-176 79.203-176 176s78.094 176 176 176c81.045 0 148.287-54.134 169.401-128H378.85c-18.745 49.561-67.138 84-122.85 84z" />
  </svg>
);

/**
 * BLESSED notifications API (export contract): subscribes to the lib/sync
 * store (fed by the shared 30s session poll — one interval app-wide, not one
 * per hook instance), derives the unread count from the server `read` column,
 * exposes Aniraku's click-mark-read and a manual refresh for the drawer's
 * reload button.
 */
export interface UseNotificationsResult {
  notifications: NotificationItem[];
  unreadCount: number;
  markRead: (id: string) => void;
  refresh: () => void;
}

export function useNotifications(): UseNotificationsResult {
  const [notifications, setNotifications] = useState<NotificationItem[]>(
    getNotifications,
  );
  useEffect(() => subscribeNotifications(setNotifications), []);

  const unreadCount = useMemo(
    () => notifications.filter((item) => !item.read).length,
    [notifications],
  );
  const markRead = useCallback((id: string) => {
    markNotificationRead(id);
  }, []);
  const refresh = useCallback(() => {
    void refreshNotifications();
  }, []);

  return { notifications, unreadCount, markRead, refresh };
}

const Notifications = ({ isOpen, onClose }: NotificationsProps) => {
  const supabaseAuth = useSupabaseAuth();
  const accountUser = supabaseAuth?.user ?? null;
  const navigate = useNavigate();
  const drawerRef = useRef<HTMLDivElement>(null);

  // Server-backed rows (30s poll in lib/sync) + `read` column as authority.
  const { notifications: items, markRead } = useNotifications();
  const unreadCount = items.filter((item) => !item.read).length;

  // Episode-alert permission surface. Re-read on open so a permission
  // changed in browser settings reflects without a reload.
  const [alertPermission, setAlertPermission] = useState(
    episodeAlertPermission,
  );
  useEffect(() => {
    if (isOpen) setAlertPermission(episodeAlertPermission());
  }, [isOpen]);
  const handleEnableAlerts = async () => {
    setAlertPermission(await requestEpisodeAlertPermission());
    if (episodeAlertPermission() === 'granted') {
      showToast('Episode alerts enabled.', { type: 'success' });
    }
  };

  // Reload motion: `spinAngle` accumulates +360 per revolution and the
  // inline rotate springs BETWEEN angles, so repeated clicks chain
  // smoothly and an in-flight refetch just retargets — no animation
  // restarts, always clockwise (reduced-motion users see no spin at all:
  // the transitions are gated in notifications.css and +360 is invisible).
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [spinAngle, setSpinAngle] = useState(0);

  useEffect(() => {
    if (!isRefreshing) return;
    const timer = setInterval(() => setSpinAngle((angle) => angle + 360), 500);
    return () => clearInterval(timer);
  }, [isRefreshing]);

  // Overlay stack: Escape closes only the top-most overlay
  useEffect(() => {
    if (!isOpen) return;
    return registerOverlayHandler(onClose);
  }, [isOpen, onClose]);

  // Outside-click via drawer ref. The full-screen overlay swallows
  // its own mousedown (and closes on its click) first, so this listener only
  // catches elements painted above the overlay — e.g. toasts.
  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (drawerRef.current && !drawerRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen, onClose]);

  const handleReload = () => {
    if (!accountUser) {
      // account-session warning (guests never reach the API)
      showToast('Please log in to refresh notifications.', { type: 'warning' });
      return;
    }
    if (isRefreshing) return;
    setSpinAngle((angle) => angle + 360); // first revolution, immediately
    setIsRefreshing(true);
    // logged-in refetch → GET /api/v1/notifications + own Supabase rows
    // (session poll also runs); held ≥550ms so a fast success still
    // reads as one full spin
    const minSpin = new Promise<void>((resolve) => {
      setTimeout(resolve, 550);
    });
    void Promise.allSettled([refreshNotifications(), minSpin]).then(() => {
      setIsRefreshing(false);
    });
  };

  const handleMarkAll = () => {
    if (!accountUser) {
      // account-session warning (guests never reach the API)
      showToast('Please log in to mark notifications as read.', {
        type: 'warning',
      });
      return;
    }
    // one PUT /notifications/{id}/read per currently-unread row (server `read`
    // column flips; the store notifies this drawer)
    markAllNotificationsRead(
      items.filter((item) => !item.read).map((item) => item.id),
    );
  };

  // Aniraku row interaction: close the panel, mark read
  // ONLY when the row is unread, then open the title when it has an id.
  const handleOpenItem = (item: NotificationItem) => {
    onClose();
    if (!item.read) markRead(item.id);
    if (item.animeId !== null) navigate(infoPathFor({ id: item.animeId }));
  };

  return createPortal(
    <>
      {/* live `wh` overlay — gh.overlayContainer rules (dark scrim); the
          only prop live passes through is the backdrop z-index. Clicking the
          overlay itself closes; mousedown is swallowed there so the drawer's
          document listener cannot double-fire */}
      <div
        className={`_overlayContainer_1bzcd_1 ${isOpen ? '_visible_1bzcd_29' : ''}`}
        style={{ zIndex: 'var(--z-index-modal-backdrop)' }}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      />
      <div className="_drawer_fb11q_1" data-open={String(isOpen)} ref={drawerRef}>
        <div className="_header_fb11q_31">
          <span
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
          >
            Notifications
            {unreadCount > 0 && (
              <span className="notifCount">
                {unreadCount} new
              </span>
            )}
          </span>
          <div className="_buttonsContainer_fb11q_47">
            <button
              type="button"
              className="_iconButton_fb11q_52"
              onClick={handleReload}
              aria-label="Reload Notifications"
              aria-busy={isRefreshing}
              data-busy={String(isRefreshing)}
              tabIndex={-1}
            >
              <span className="notifReloadIcon" aria-hidden="true">
                <span
                  className="notifReloadSpin"
                  style={{ transform: `rotate(${spinAngle}deg)` }}
                >
                  <ReloadIcon />
                </span>
              </span>
            </button>
            <button
              type="button"
              className="_iconButton_fb11q_52 _markAllButton_fb11q_73"
              onClick={handleMarkAll}
            >
              <FiCheck size={12} aria-hidden="true" />
              Mark all read
            </button>
            <button
              type="button"
              className="_iconButton_fb11q_52"
              onClick={onClose}
              aria-label="Close Menu"
              tabIndex={-1}
            >
              <FiX size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="_drawerBody_fb11q_89">
          {/* Episode-alert permission (Notification API). Permission is only
              requested from this button — never on page load. */}
          {accountUser && alertPermission !== 'unsupported' && (
            <div
              className="notifAlertsRow"
              style={{
                display: 'flex',
                gap: 10,
                alignItems: 'center',
                padding: '10px 14px',
                borderBottom: '1px solid var(--global-border-color)',
                background: 'var(--global-div-tr)',
                fontSize: 12.5,
                color: 'var(--global-text-muted-strong)',
              }}
            >
              <FiBell size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
              {alertPermission === 'granted' ? (
                <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  <FiCheck size={12} aria-hidden="true" />
                  Episode alerts on — we&apos;ll ping you when a new episode
                  drops, even in a background tab.
                </span>
              ) : alertPermission === 'denied' ? (
                <span>
                  Episode alerts are blocked — allow notifications for this
                  site in your browser settings.
                </span>
              ) : (
                <>
                  <span style={{ flex: 1 }}>
                    Get OS alerts when new episodes drop — even while Aniraku
                    is in a background tab.
                  </span>
                  <button
                    type="button"
                    onClick={handleEnableAlerts}
                    style={{
                      flexShrink: 0,
                      padding: '6px 12px',
                      borderRadius: 8,
                      background: 'var(--primary-accent)',
                      color: 'var(--global-primary-bg)',
                      fontWeight: 700,
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: 12.5,
                    }}
                  >
                    Enable
                  </button>
                </>
              )}
            </div>
          )}
          <div className="_notificationList_fb11q_80">
              {items.length === 0 ? (
                <div className="_listEmptyState_fb11q_171 notifEmpty">
                  <FiBell className="notifEmptyIcon" aria-hidden="true" />
                  <strong className="notifEmptyTitle">
                    No notifications yet
                  </strong>
                  <span className="notifEmptySub">You&apos;re all caught up.</span>
                </div>
              ) : (
                items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="notifRow"
                    data-read={String(item.read)}
                    onClick={() => handleOpenItem(item)}
                  >
                    <span className="notifRowMsg">
                      {item.message}
                      {!item.read && (
                        <span className="notifNew">NEW</span>
                      )}
                    </span>
                    {item.createdAt && (
                      <span className="notifRowTime">
                        {new Date(item.createdAt).toLocaleString()}
                      </span>
                    )}
                  </button>
                ))
              )}
          </div>
        </div>
      </div>
    </>,
    document.body
  );
};

export default Notifications;
