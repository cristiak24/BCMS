import { useEffect, useState } from 'react';
import { Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import { tr } from '../../i18n';

function isOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * A slim notice at the top of the page while the device has no connection:
 * without it a page with no signal sat on „Se încarcă…” and then blamed the
 * server. Gone again as soon as the connection is back.
 */
export default function OfflineBanner() {
  const [offline, setOffline] = useState(isOffline);

  useEffect(() => {
    const update = () => setOffline(isOffline());
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  if (!offline) return null;
  return (
    <View className="w-full px-3 sm:px-4 lg:px-6 xl:px-8 pt-3">
      <View
        accessibilityRole="status"
        className="rounded-[12px] border px-3 py-2.5 flex-row items-center gap-2.5"
        style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' }}
      >
        <MaterialIcons name="cloud-off" size={17} color="var(--c-warning-fg)" />
        <Text className="flex-1 min-w-0 text-[13px] font-semibold" style={{ color: 'var(--c-ink)' }}>
          {tr('Fără conexiune la internet.')}
          <Text className="font-medium" style={{ color: 'var(--c-muted)' }}>{` ${tr('Ce vezi poate să nu fie la zi.')}`}</Text>
        </Text>
      </View>
    </View>
  );
}
