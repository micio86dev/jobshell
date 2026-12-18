import { handleWebinarGet, handleWebinarPost } from '../../_lib/webinar.js';

export const onRequestGet = ({ env }) => handleWebinarGet(env);
export const onRequestPost = ({ request, env, waitUntil }) => handleWebinarPost(request, env, { waitUntil });
