import { useEffect, useState } from 'react';
import { announcementsApi } from '../services/announcementsApi';

/**
 * Unread announcements, for the badge on the „Anunțuri” menu item (Val 5).
 * Read when the layout mounts and again when leaving the announcements page,
 * like the GDPR requests badge; a failure just shows no badge.
 */
export function useUnreadAnnouncements(onAnnouncementsPage: boolean) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (onAnnouncementsPage) return undefined;
    let active = true;
    announcementsApi.summary()
      .then((summary) => { if (active) setCount(summary.unreadCount); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [onAnnouncementsPage]);
  return onAnnouncementsPage ? 0 : count;
}
