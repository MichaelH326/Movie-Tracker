// The Firebase project that signs people in. These values are public by design: they say which project
// to talk to, and give access to nothing. Libraries are on Kinora's own server. null turns accounts off everywhere.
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

// For tests against Firebase's emulator: 'http://127.0.0.1:9099'
export const emulator = null;
