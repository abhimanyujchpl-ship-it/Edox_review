const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const pool = require('./database');
require('dotenv').config();

// Allow deployments to disable Google OAuth cleanly (e.g., Render without creds)
const googleEnabled =
  (process.env.GOOGLE_AUTH_ENABLED || 'true').toLowerCase() !== 'false' &&
  process.env.GOOGLE_CLIENT_ID &&
  process.env.GOOGLE_CLIENT_SECRET &&
  process.env.GOOGLE_CALLBACK_URL;

if (googleEnabled) {
  passport.use(
    new GoogleStrategy(
      {
        clientID: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        callbackURL: process.env.GOOGLE_CALLBACK_URL,
      },
      async (accessToken, refreshToken, profile, done) => {
        try {
          // Check if user exists
          const existingUser = await pool.query(
            'SELECT * FROM users WHERE google_id = $1 OR email = $2',
            [profile.id, profile.emails[0].value]
          );

          if (existingUser.rows.length > 0) {
            // Update Google ID if user exists but logged in with email before
            if (!existingUser.rows[0].google_id) {
              await pool.query(
                'UPDATE users SET google_id = $1, avatar = $2 WHERE id = $3',
                [profile.id, profile.photos[0]?.value, existingUser.rows[0].id]
              );
            }
            return done(null, existingUser.rows[0]);
          }

          // Create new user
          const newUser = await pool.query(
            `INSERT INTO users (email, name, google_id, avatar, is_verified) 
             VALUES ($1, $2, $3, $4, true) 
             RETURNING *`,
            [
              profile.emails[0].value,
              profile.displayName,
              profile.id,
              profile.photos[0]?.value,
            ]
          );

          return done(null, newUser.rows[0]);
        } catch (error) {
          return done(error, null);
        }
      }
    )
  );
} else {
  console.warn('Google OAuth disabled: GOOGLE_AUTH_ENABLED=false or client credentials missing.');
}

passport.serializeUser((user, done) => {
  done(null, user.id);
});

passport.deserializeUser(async (id, done) => {
  try {
    const user = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
    done(null, user.rows[0]);
  } catch (error) {
    done(error, null);
  }
});

module.exports = passport;
