<?php

namespace App\Http\Controllers;

use App\Models\User;
use Firebase\JWT\JWT;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;

class AuthController extends Controller
{
    private function makeToken(User $user): string
    {
        $payload = [
            'sub' => $user->id,
            'name' => $user->name,
            'email' => $user->email,
            'iat' => time(),
            'exp' => time() + (60 * 60 * 24), // 24 jam
        ];
        $secret = env('JWT_SECRET') ?: getenv('JWT_SECRET') ?: 'weatherwatch_super_secret_jwt_key_2026_minimal_32_chars';
        return JWT::encode($payload, $secret, 'HS256');
    }

    public function register(Request $request)
    {
        $data = $request->validate([
            'name' => 'required|string|max:100',
            'email' => 'required|email|unique:users,email',
            'password' => 'required|string|min:6',
        ]);

        $user = User::create([
            'name' => $data['name'],
            'email' => $data['email'],
            'password' => Hash::make($data['password']),
        ]);

        return response()->json([
            'user' => $user->only(['id', 'name', 'email']),
            'token' => $this->makeToken($user),
        ], 201);
    }

    public function login(Request $request)
    {
        $data = $request->validate([
            'email' => 'required|email',
            'password' => 'required|string',
        ]);

        $user = User::where('email', $data['email'])->first();
        if (!$user || !Hash::check($data['password'], $user->password)) {
            return response()->json(['error' => 'Email atau password salah'], 401);
        }

        return response()->json([
            'user' => $user->only(['id', 'name', 'email']),
            'token' => $this->makeToken($user),
        ]);
    }
}
