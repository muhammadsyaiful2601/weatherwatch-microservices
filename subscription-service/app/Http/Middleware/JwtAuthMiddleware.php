<?php

namespace App\Http\Middleware;

use Closure;
use Firebase\JWT\JWT;
use Firebase\JWT\Key;
use Illuminate\Http\Request;

class JwtAuthMiddleware
{
    public function handle(Request $request, Closure $next)
    {
        $header = $request->header('Authorization', '');
        if (!str_starts_with($header, 'Bearer ')) {
            return response()->json(['error' => 'Token JWT tidak ditemukan'], 401);
        }

        $token = substr($header, 7);
        $secret = env('JWT_SECRET') ?: getenv('JWT_SECRET') ?: 'weatherwatch_super_secret_jwt_key_2026_minimal_32_chars';

        try {
            $decoded = JWT::decode($token, new Key($secret, 'HS256'));
            $request->attributes->set('auth_user_id', $decoded->sub);
            $request->attributes->set('auth_user_email', $decoded->email ?? null);
        } catch (\Throwable $e) {
            return response()->json(['error' => 'Token JWT tidak valid atau kedaluwarsa'], 401);
        }

        return $next($request);
    }
}
