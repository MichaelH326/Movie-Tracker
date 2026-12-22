// The parts of Firebase that Kinora uses (web/js/account.js). scripts/build-firebase.mjs bundles them into one file,
// which is only loaded by people who sign in or open the sign-in choices.
export { initializeApp } from 'firebase/app';
export {
  initializeAuth, connectAuthEmulator, indexedDBLocalPersistence, browserLocalPersistence,
  OAuthProvider, EmailAuthProvider, signInWithCredential, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, linkWithCredential, updatePassword, reauthenticateWithCredential,
  deleteUser, signOut,
} from 'firebase/auth';
