import { loadServerEnv } from './lib/loadEnv';
import { app } from './app';
import { startAnnouncementDispatcher } from './lib/announcements';

loadServerEnv();

const port = process.env.PORT || 3000;

app.listen(port, () => {
    console.log(`Server is running on port ${port}`);
    // Scheduled announcements (Val 5): at start-up, then every 5 minutes.
    startAnnouncementDispatcher();
});
