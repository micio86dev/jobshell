import { handleUnsubscribe } from '../../_lib/unsubscribe.js';

export const onRequestGet = ({ request, env }) => handleUnsubscribe(request, env);
export const onRequestPost = ({ request, env }) => handleUnsubscribe(request, env);
