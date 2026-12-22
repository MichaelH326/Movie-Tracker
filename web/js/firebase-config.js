// The Firebase project that keeps accounts and their libraries. These values are public by design: they say which project
// to talk to, and firebase/firestore.rules decides who may read what. null turns accounts off everywhere.
export const firebaseConfig = {
  apiKey: 'AIzaSyCvSrbCxcwDbkbTlN43HNxOofNjmgyYQzk',
  authDomain: 'kinora-a34a9.firebaseapp.com',
  projectId: 'kinora-a34a9',
  storageBucket: 'kinora-a34a9.firebasestorage.app',
  messagingSenderId: '938354475077',
  appId: '1:938354475077:web:854b93a126c1d8bf4f632c',
};

// false: only browsers that have opened Kinora with ?accounts=on see accounts. true: everyone does.
export const accountsOpen = false;

// For tests against Firebase's emulators: { auth: 'http://127.0.0.1:9099', firestore: ['127.0.0.1', 8080] }
export const emulators = null;
