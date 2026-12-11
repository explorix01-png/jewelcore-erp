import { QueryClient } from '@tanstack/react-query';


export const queryClientInstance = new QueryClient({
	defaultOptions: {
		// 'always': queries run even when the browser reports offline; src/api/client.js answers them from the device.
		queries: {
			refetchOnWindowFocus: false,
			retry: 1,
			networkMode: 'always',
		},
		mutations: {
			networkMode: 'always',
		},
	},
});