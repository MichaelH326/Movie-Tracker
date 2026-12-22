// The parts of Firebase that Kinora uses (web/js/account.js). scripts/build-firebase.mjs bundles them into one file,
// which is only loaded by people who sign in or open the sign-in choices.
export { initializeApp } from 'firebase/app';
export {
  initializeAuth, connectAuthEmulator, indexedDBLocalPersistence, browserLocalPersistence, browserPopupRedirectResolver,
  GoogleAuthProvider, EmailAuthProvider, signInWithPopup, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, linkWithCredential, updatePassword, reauthenticateWithCredential, reauthenticateWithPopup,
  deleteUser, signOut,
} from 'firebase/auth';
export {
  initializeFirestore, connectFirestoreEmulator, doc, getDocFromServer, onSnapshot, runTransaction, deleteDoc, serverTimestamp, Bytes,
} from 'firebase/firestore';
