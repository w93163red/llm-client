# User-started assign and send message

The user can start a sub-session or message another session from the Mishu menus, without an agent calling a tool. The routes act in one session S and obey the same rules as the agent tools: the depth cap, the allow-list (caller and children only) and the durable queue. The text reaches the other agent framed as the user's own, not as agent text.

## Sub-features

- `user-assign` starts a child of S with the chosen agent and prompt (`POST /api/comms/sessions/:id/assign`, 201 with the session). Its final answer comes back to S as a result message. The child's first prompt begins `Task from the user, sent through Mishu from agent session <S>`.
- `user-message` queues a message from S to a session S may address (`POST /api/comms/sessions/:id/messages`, 202 with the message). The stored message has `origin: "user"`, and the receiver sees `Message from the user, sent through Mishu from agent session <S>`.
- `user-guards` refuses S at depth 2 with 409 and the cap text, a sibling or stranger with 403 and the allow-list text, an unknown session with 404, a message to itself with 400, a foreign Origin with 403 and a body that is not JSON with 400. A refusal creates no session and queues nothing.
- `user-restart` keeps a user message that waits for a busy receiver across a SIGKILL and two restarts: delivered once, `origin` kept.
- `user-rename` renames a session (`POST /api/sessions/:id/rename`): the name survives the first prompt and an open transcript gets a `title` event.

## How to get to it (user POV)

- Right-click (or Shift+F10 on) a session row, a message or a tool row, then `Ask another agent…` or `Send message…`.
- The Tasks and Messages tabs show the result.

## Driving it with curl helpers

Preconditions: baseline.

- **Run it.** `scripts/drive.sh user` runs the five flows; `drive.sh all` includes them, `user-restart` with the restart flows.
- **Assign.** `curl -X POST -H 'content-type: application/json' --data '{"agent":"fake","prompt":"pong"}' $URL/api/comms/sessions/<lead>/assign`.
- **Message.** `--data '{"to":"<child>","message":"hello"}'` on `/api/comms/sessions/<lead>/messages`. `GET /api/comms/messages?session=<child>` shows `origin` `user`.

## Gotchas

- The route trusts the session id in the path: the user acts as that session. The server checks the relation, so a sibling pair is refused even though the user may open both.
- The routes sit behind the same guards as every other `/api` route: the password gate when one is set, the Host and Origin check, and `application/json` bodies only.
- A user message is still not consent for the receiver's own permission prompts. It waits while the receiver waits for the user, as an agent message does.
